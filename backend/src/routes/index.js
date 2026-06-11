import { Router } from "express";
import healthRouter from "./health.js";
import documentsRouter from "./documents.js";
import chatRouter from "./chat.js";
import chatsRouter from "./chats.js";

const apiRouter = Router();

apiRouter.use("/health", healthRouter);
apiRouter.use("/documents", documentsRouter);
apiRouter.use("/chat", chatRouter);
apiRouter.use("/chats", chatsRouter);

export default apiRouter;
