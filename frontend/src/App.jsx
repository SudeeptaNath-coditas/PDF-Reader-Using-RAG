import { useState, useRef, useEffect, useCallback } from 'react'

const MAX_FILE_MB = 20

function UploadScreen({ onUploaded }) {
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef(null)

  const handleFile = useCallback(async (file) => {
    if (!file) return
    if (file.type !== 'application/pdf') {
      setError('Only PDF files are supported.')
      return
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setError(`File too large. Max size is ${MAX_FILE_MB} MB.`)
      return
    }
    setError('')
    setLoading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/documents/upload', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Upload failed')
      onUploaded({ document_id: data.document_id, filename: file.name, chunk_count: data.chunk_count })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [onUploaded])

  const onDrop = useCallback((e) => {
    e.preventDefault()
    setDragging(false)
    handleFile(e.dataTransfer.files[0])
  }, [handleFile])

  return (
    <div className="upload-screen">
      <div
        className={`upload-card${dragging ? ' drag-over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <div className="upload-icon">📄</div>
        <h2>Upload your PDF</h2>
        <p>Drag and drop a PDF here, or click the button below to select a file.</p>
        <button
          className="btn-upload"
          disabled={loading}
          onClick={() => inputRef.current?.click()}
        >
          {loading ? 'Uploading…' : 'Choose PDF'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf"
          style={{ display: 'none' }}
          onChange={(e) => handleFile(e.target.files[0])}
        />
        {loading && <p className="upload-progress">Processing and embedding chunks…</p>}
        {error && <p className="upload-error">{error}</p>}
        <p className="upload-hint">Max {MAX_FILE_MB} MB · Text-based PDFs only</p>
      </div>
    </div>
  )
}

function ChatScreen({ doc }) {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [chatId, setChatId] = useState(null)
  const [chatError, setChatError] = useState('')
  const bottomRef = useRef(null)
  const textareaRef = useRef(null)

  // Create or restore a chat session for this document.
  // chat_id is persisted in localStorage so a page refresh reuses the same thread.
  useEffect(() => {
    const storageKey = `chat:${doc.document_id}`
    const saved = localStorage.getItem(storageKey)

    if (saved) {
      // existing session — set id then load history
      setChatId(saved)
      fetch(`/chats/${saved}/messages`)
        .then(r => r.json())
        .then(data => {
          if (data.messages) setMessages(data.messages)
        })
        .catch(() => {/* history load failure is non-fatal; chat still works */})
      return
    }

    // new session
    fetch('/chats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ document_id: doc.document_id }),
    })
      .then(r => r.json())
      .then(data => {
        if (data.chat_id) {
          localStorage.setItem(storageKey, data.chat_id)
          setChatId(data.chat_id)
        } else {
          setChatError('Could not start chat session.')
        }
      })
      .catch(() => setChatError('Could not start chat session.'))
  }, [doc.document_id])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const send = useCallback(async () => {
    const question = input.trim()
    if (!question || streaming || !chatId) return

    setInput('')
    setMessages(prev => [...prev, { role: 'user', content: question }])
    setStreaming(true)

    // add placeholder for assistant
    setMessages(prev => [...prev, { role: 'assistant', content: '', streaming: true }])

    try {
      const res = await fetch('/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_id: doc.document_id, chat_id: chatId, question }),
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Request failed' }))
        setMessages(prev => {
          const copy = [...prev]
          copy[copy.length - 1] = { role: 'assistant', content: `Error: ${err.error}`, streaming: false }
          return copy
        })
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        const lines = buffer.split('\n')
        buffer = lines.pop() // keep incomplete last line

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const payload = line.slice(6)
          if (payload === '[DONE]') continue
          try {
            const token = JSON.parse(payload)
            setMessages(prev => {
              const copy = [...prev]
              copy[copy.length - 1] = {
                ...copy[copy.length - 1],
                content: copy[copy.length - 1].content + token,
              }
              return copy
            })
          } catch { /* ignore malformed lines */ }
        }
      }
    } catch (err) {
      setMessages(prev => {
        const copy = [...prev]
        copy[copy.length - 1] = { role: 'assistant', content: `Error: ${err.message}`, streaming: false }
        return copy
      })
    } finally {
      setMessages(prev => {
        const copy = [...prev]
        copy[copy.length - 1] = { ...copy[copy.length - 1], streaming: false }
        return copy
      })
      setStreaming(false)
    }
  }, [input, streaming, doc.document_id, chatId])

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  // auto-resize textarea
  const onInput = (e) => {
    setInput(e.target.value)
    e.target.style.height = 'auto'
    e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`
  }

  if (chatError) return (
    <div className="chat-screen">
      <div className="empty-chat">
        <h3>Session error</h3>
        <p>{chatError}</p>
      </div>
    </div>
  )

  if (!chatId) return (
    <div className="chat-screen">
      <div className="empty-chat">
        <p>Starting chat session…</p>
      </div>
    </div>
  )

  return (
    <div className="chat-screen">
      <div className="messages">
        {messages.length === 0 && (
          <div className="empty-chat">
            <h3>Ask anything about your PDF</h3>
            <p>The assistant will answer using only the content of your document.</p>
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`message ${msg.role}`}>
            <span className="message-label">{msg.role === 'user' ? 'You' : 'Assistant'}</span>
            <div className="message-bubble">
              {msg.content}
              {msg.streaming && <span className="cursor" />}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <div className="input-bar">
        <textarea
          ref={textareaRef}
          rows={1}
          placeholder="Ask a question about your PDF…"
          value={input}
          onInput={onInput}
          onChange={onInput}
          onKeyDown={onKeyDown}
          disabled={streaming}
        />
        <button className="btn-send" onClick={send} disabled={!input.trim() || streaming} title="Send">
          ➤
        </button>
      </div>
    </div>
  )
}

export default function App() {
  const [doc, setDoc] = useState(null)

  const handleNewSession = () => {
    if (doc) localStorage.removeItem(`chat:${doc.document_id}`)
    setDoc(null)
  }

  return (
    <div className="app">
      <header className="header">
        <span className="header-title">RAG PDF Reader</span>
        {doc && (
          <div className="header-doc">
            <span className="dot-green" />
            <span className="header-doc-name" title={doc.filename}>{doc.filename}</span>
            <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>· {doc.chunk_count} chunks</span>
            <button className="btn-new" onClick={handleNewSession} title="Upload a new PDF">✕ New</button>
          </div>
        )}
      </header>

      {doc ? <ChatScreen doc={doc} /> : <UploadScreen onUploaded={setDoc} />}
    </div>
  )
}
