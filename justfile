# Shortcuts for the npm scripts in package.json. Run `just` to list them.

# List recipes
default:
    @just --list

# Install dependencies from the lockfile
install:
    npm ci

# Compile to dist/
build:
    npm run build

# Run the TUI from source (args pass through, e.g. `just dev kit`)
dev *args:
    npm run dev -- {{args}}

# Run the compiled binary
start *args:
    npm start -- {{args}}

# Run tests (args go to vitest, e.g. `just test src/vault`)
test *args:
    npm test -- {{args}}

# Biome check (lint + format)
lint:
    npm run lint

# Biome check with fixes written
fix:
    npm run lint:fix

# tsc --noEmit, including tests
typecheck:
    npm run typecheck

# lint + typecheck + test, the same as GitHub Actions
ci:
    npm run ci

# Swift tests for the iPhone app's shared code
test-apple:
    cd apple && swift test
