export type BenchmarkDatasetId = "chinook" | "bird_minidev" | "spider_1" | "spider_2";

export type BenchmarkArchitecture =
  | "direct_single"
  | "schema_context"
  | "kg_assisted"
  | "multi_agent"
  | "multi_agent_rag";

export type BenchmarkDifficulty = "easy" | "medium" | "hard";

export type BenchmarkQuestion = {
  id: string;
  databaseId: string;
  difficulty: BenchmarkDifficulty;
  question: string;
  referenceSql: string;
  expectedTables: string[];
  expectedColumns: string[];
  dialect: "sqlite" | "postgres" | "mysql";
};

export type BenchmarkDatasetMeta = {
  id: BenchmarkDatasetId;
  name: string;
  licenseNote: string;
  dialect: "sqlite" | "postgres" | "mysql";
  builtinQuestions: number;
  externalImportRequired: boolean;
  description: string;
};

export const BENCHMARK_DATASETS: BenchmarkDatasetMeta[] = [
  {
    id: "chinook",
    name: "Chinook Digital Media Store",
    licenseNote: "MIT License — classic public sample database.",
    dialect: "postgres",
    builtinQuestions: 10,
    externalImportRequired: false,
    description: "Artists, albums, tracks, customers, invoices, and employees.",
  },
  {
    id: "bird_minidev",
    name: "BIRD-SQL Mini-Dev",
    licenseNote: "CC BY-SA 4.0 — download locally; never redistributed in repo.",
    dialect: "sqlite",
    builtinQuestions: 0,
    externalImportRequired: true,
    description: "Challenging real-world cross-domain SQL reasoning benchmarks.",
  },
  {
    id: "spider_1",
    name: "Spider 1.0",
    licenseNote: "CC BY-SA 4.0 — Yale Semantic Parsing dataset (import locally).",
    dialect: "sqlite",
    builtinQuestions: 0,
    externalImportRequired: true,
    description: "Complex cross-domain Text-to-SQL with multi-table joins and subqueries.",
  },
  {
    id: "spider_2",
    name: "Spider 2.0",
    licenseNote: "Apache 2.0 — enterprise multi-dialect workflows (import locally).",
    dialect: "postgres",
    builtinQuestions: 0,
    externalImportRequired: true,
    description: "Enterprise-scale schemas, long contexts, and analytical SQL workflows.",
  },
];

export const CHINOOK_SCHEMA_DDL = `
artists(artist_id PK, name)
albums(album_id PK, title, artist_id FK -> artists.artist_id)
genres(genre_id PK, name)
tracks(track_id PK, name, album_id FK -> albums.album_id, genre_id FK -> genres.genre_id, milliseconds, unit_price)
employees(employee_id PK, first_name, last_name, title, reports_to FK -> employees.employee_id, city, country)
customers(customer_id PK, first_name, last_name, email, country, support_rep_id FK -> employees.employee_id)
invoices(invoice_id PK, customer_id FK -> customers.customer_id, invoice_date, billing_country, total)
invoice_lines(invoice_line_id PK, invoice_id FK -> invoices.invoice_id, track_id FK -> tracks.track_id, unit_price, quantity)
`.trim();

export const CHINOOK_QUESTIONS: BenchmarkQuestion[] = [
  {
    id: "ch-01",
    databaseId: "chinook",
    difficulty: "easy",
    question: "How many customers are in the database?",
    referenceSql: "SELECT COUNT(*) AS customer_count FROM customers",
    expectedTables: ["customers"],
    expectedColumns: [],
    dialect: "postgres",
  },
  {
    id: "ch-02",
    databaseId: "chinook",
    difficulty: "easy",
    question: "List the top 5 most expensive tracks by unit price.",
    referenceSql: "SELECT name, unit_price FROM tracks ORDER BY unit_price DESC LIMIT 5",
    expectedTables: ["tracks"],
    expectedColumns: ["name", "unit_price"],
    dialect: "postgres",
  },
  {
    id: "ch-03",
    databaseId: "chinook",
    difficulty: "easy",
    question: "Find the total revenue across all invoices.",
    referenceSql: "SELECT SUM(total) AS total_revenue FROM invoices",
    expectedTables: ["invoices"],
    expectedColumns: ["total"],
    dialect: "postgres",
  },
  {
    id: "ch-04",
    databaseId: "chinook",
    difficulty: "medium",
    question: "Show total invoice revenue by billing country ordered from highest to lowest.",
    referenceSql:
      "SELECT billing_country, SUM(total) AS revenue FROM invoices GROUP BY billing_country ORDER BY revenue DESC",
    expectedTables: ["invoices"],
    expectedColumns: ["billing_country", "total"],
    dialect: "postgres",
  },
  {
    id: "ch-05",
    databaseId: "chinook",
    difficulty: "medium",
    question: "List each artist and how many albums they have.",
    referenceSql:
      "SELECT a.name, COUNT(al.album_id) AS album_count FROM artists a JOIN albums al ON a.artist_id = al.artist_id GROUP BY a.name ORDER BY album_count DESC",
    expectedTables: ["artists", "albums"],
    expectedColumns: ["name", "artist_id", "album_id"],
    dialect: "postgres",
  },
  {
    id: "ch-06",
    databaseId: "chinook",
    difficulty: "medium",
    question: "Which 5 genres have the most tracks?",
    referenceSql:
      "SELECT g.name, COUNT(t.track_id) AS track_count FROM genres g JOIN tracks t ON g.genre_id = t.genre_id GROUP BY g.name ORDER BY track_count DESC LIMIT 5",
    expectedTables: ["genres", "tracks"],
    expectedColumns: ["name", "genre_id", "track_id"],
    dialect: "postgres",
  },
  {
    id: "ch-07",
    databaseId: "chinook",
    difficulty: "medium",
    question: "Find the top 10 customers by total spending.",
    referenceSql:
      "SELECT c.customer_id, c.first_name, c.last_name, SUM(i.total) AS total_spent FROM customers c JOIN invoices i ON c.customer_id = i.customer_id GROUP BY c.customer_id, c.first_name, c.last_name ORDER BY total_spent DESC LIMIT 10",
    expectedTables: ["customers", "invoices"],
    expectedColumns: ["customer_id", "first_name", "last_name", "total"],
    dialect: "postgres",
  },
  {
    id: "ch-08",
    databaseId: "chinook",
    difficulty: "hard",
    question: "Calculate total track sales revenue per genre.",
    referenceSql:
      "SELECT g.name, SUM(il.unit_price * il.quantity) AS revenue FROM invoice_lines il JOIN tracks t ON il.track_id = t.track_id JOIN genres g ON t.genre_id = g.genre_id GROUP BY g.name ORDER BY revenue DESC",
    expectedTables: ["invoice_lines", "tracks", "genres"],
    expectedColumns: ["name", "unit_price", "quantity", "track_id", "genre_id"],
    dialect: "postgres",
  },
  {
    id: "ch-09",
    databaseId: "chinook",
    difficulty: "hard",
    question: "Show total invoice revenue managed by each support rep employee.",
    referenceSql:
      "SELECT e.employee_id, e.first_name, e.last_name, SUM(i.total) AS managed_revenue FROM employees e JOIN customers c ON e.employee_id = c.support_rep_id JOIN invoices i ON c.customer_id = i.customer_id GROUP BY e.employee_id, e.first_name, e.last_name ORDER BY managed_revenue DESC",
    expectedTables: ["employees", "customers", "invoices"],
    expectedColumns: ["employee_id", "support_rep_id", "customer_id", "total"],
    dialect: "postgres",
  },
  {
    id: "ch-10",
    databaseId: "chinook",
    difficulty: "hard",
    question: "Find customers who have spent more than the average customer total spending.",
    referenceSql:
      "SELECT c.customer_id, c.first_name, c.last_name, SUM(i.total) AS spent FROM customers c JOIN invoices i ON c.customer_id = i.customer_id GROUP BY c.customer_id, c.first_name, c.last_name HAVING SUM(i.total) > (SELECT AVG(cust_total) FROM (SELECT SUM(total) AS cust_total FROM invoices GROUP BY customer_id) t)",
    expectedTables: ["customers", "invoices"],
    expectedColumns: ["customer_id", "total"],
    dialect: "postgres",
  },
];

export function getQuestionsForDataset(datasetId: BenchmarkDatasetId): BenchmarkQuestion[] {
  if (datasetId === "chinook") return CHINOOK_QUESTIONS;
  return [];
}
