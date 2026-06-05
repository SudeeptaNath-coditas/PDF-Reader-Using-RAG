import pg from "pg";
import { config } from "./config.js";

const { Pool } = pg;

if (!config.databaseUrl) throw new Error("DATABASE_URL is not set");

const pool = new Pool({ connectionString: config.databaseUrl });

export default pool;
