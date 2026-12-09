---
name: content-setup
description: Check that this computer is ready for TPR content work (adding benchmark data or pathway descriptions) and explain how to fix anything missing. Use when someone sets up their laptop, or when an import fails because a tool, the Azure token or the preparation repository is missing.
disable-model-invocation: true
---

# Check the content-work setup

The person running this is on the content team and may not be a developer. Use plain language, say what each check is for, and give one concrete next step for anything that fails. Guide: `docs/content/setup.md`.

**This skill only checks.** Don't install system software (Node.js, R, git, gh) yourself: give the link and let the person install it, since it may need IT approval. You may offer to run `npm ci` or install R packages, after the person agrees.

## Never show the Azure token

`PBTA_SAS_TOKEN` grants access to the source data. Never print it, read `~/.Renviron`, or list environment variables (`env`, `printenv`, `Sys.getenv()` without a name). Only ever check _whether_ it is set, as below. If the person pastes a token into the chat, tell them it is now in the chat history and they should create a new one (see the preparation repository's `docs/renewing-the-sas-token.md`).

## Checks

Run them in this order, then show a short table: check, result (OK / needs fixing), what to do.

1. **Node.js** (runs the import scripts): `node --version`. It should match `.nvmrc` in this folder. Another 22.x version is fine. Missing or older: install Node.js 22 LTS from https://nodejs.org/en/download.
2. **This project's packages:** check that `node_modules` exists. If not, offer to run `npm ci`. It takes a minute or two.
3. **git** (saves and shares changes): `git --version`, and `git remote get-url origin` should point to `RMI/tpr`.
4. **GitHub CLI** (opens pull requests): `gh --version` and `gh auth status`. Not signed in: the person runs `gh auth login` themselves and follows the prompts (GitHub.com, HTTPS, log in with a web browser).
5. **R and its packages, the Azure token and the TPR path** (prepare benchmark data), in one command:

   ```sh
   Rscript -e 'cat("R version:", as.character(getRversion()), "\n"); p <- c("AzureStor", "tidyverse", "readxl", "writexl", "jsonlite", "knitr"); m <- p[!vapply(p, requireNamespace, logical(1), quietly = TRUE)]; cat("Missing R packages:", if (length(m)) m else "none", "\n"); cat("Azure token set:", nzchar(Sys.getenv("PBTA_SAS_TOKEN")), "\n"); cat("TPR_REPO_PATH:", Sys.getenv("TPR_REPO_PATH"), "\n")'
   ```

   Ignore the tidyverse start-up lines in the output.
   - **R missing, or not 4.4.x:** install R 4.4.2 using the links in the preparation repository's README ("One-time setup").
   - **Missing R packages:** offer to install them: `Rscript -e 'install.packages(c(<the missing ones>), repos = "https://cloud.r-project.org")'`.
   - **Azure token set: FALSE:** the person adds `PBTA_SAS_TOKEN=<their token>` to the file `.Renviron` in their home folder, then opens a new terminal or restarts the app. They can open the file from R with `file.edit("~/.Renviron")`. They edit it themselves; you can't read or change it. No token yet: see `docs/renewing-the-sas-token.md` in the preparation repository, or ask a developer.
   - **TPR_REPO_PATH** must be this folder's full path (compare with `pwd`). Blank or different: the person adds or corrects `TPR_REPO_PATH=<this folder>` in the same `.Renviron` file. Give them the exact line to add.

6. **The preparation repository** (`RMI/tpr_benchmark_data_preparation`): look for it next to this folder (`../tpr_benchmark_data_preparation`). If it isn't there, ask where it is. Not cloned at all: offer to run `git clone https://github.com/RMI/tpr_benchmark_data_preparation.git` next to this folder. Then check `git -C <path> status -sb`: it should be on `main` with no changed files. Anything else: say so and ask a developer before changing it.

A token that is set can still have expired. Only a run shows that: the add-benchmark-data skill explains the message.

## When everything is OK

Say the computer is ready. Suggest `/add-benchmark-data` as the next step, and remind them that Claude will ask before running some commands: they can approve each one after reading what it does.
