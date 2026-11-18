import { defineConfig } from "drizzle-kit";

export default defineConfig({
  out: "./migrations",
  schema: "./src/schema/index.ts",
  dialect: "postgresql",
  schemaFilter: ["public", "site"],
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
