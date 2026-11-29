"""Add the branch classification without rewriting other SQLite tables."""
import sqlite3
from pathlib import Path

database = Path(__file__).resolve().parent.parent / "prisma" / "dev.db"
with sqlite3.connect(database) as connection:
    columns = {row[1] for row in connection.execute('PRAGMA table_info("Branch")')}
    if "branchType" not in columns:
        connection.execute('ALTER TABLE "Branch" ADD COLUMN "branchType" TEXT NOT NULL DEFAULT \'BOTH\'')
    print("branchType column ready")
