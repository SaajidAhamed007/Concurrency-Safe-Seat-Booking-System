#!/bin/bash
# Database setup — creates schema and optionally seeds data
set -euo pipefail

DB_HOST=${DB_HOST:-localhost}
DB_PORT=${DB_PORT:-5432}
DB_NAME=${DB_NAME:-Concurrency}
DB_USER=${DB_USER:-postgres}
SEED=${SEED:-true}
SKIP_CONFIRM=${SKIP_CONFIRM:-false}

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

echo "Database Setup"
echo "=============="
echo "Host: $DB_HOST  Port: $DB_PORT  Database: $DB_NAME  User: $DB_USER"

if [[ "$SKIP_CONFIRM" != "true" ]]; then
  read -p "Proceed? (y/n) " -n 1 -r
  echo
  if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "Setup cancelled."
    exit 1
  fi
fi

export PGPASSWORD="${DB_PASSWORD:-}"

echo "Ensuring database exists..."
psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -tc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" | grep -q 1 || \
  psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -c "CREATE DATABASE \"$DB_NAME\";"

echo "Applying schema..."
psql -h "$DB_HOST" -p "$DB_PORT" -d "$DB_NAME" -U "$DB_USER" -f "$SCRIPT_DIR/schema.sql"

if [[ "$SEED" == "true" ]]; then
  echo "Loading seeds..."
  psql -h "$DB_HOST" -p "$DB_PORT" -d "$DB_NAME" -U "$DB_USER" -f "$SCRIPT_DIR/seeds.sql"
fi

echo "✓ Database setup completed"
