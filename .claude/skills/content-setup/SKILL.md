---
name: content-setup
description: Check that this computer is ready for TPR content work (adding pathway descriptions, benchmark data or both) and explain how to fix anything missing. Use when someone sets up their laptop, or when an import fails because a tool, the Azure token or the preparation repository is missing.
disable-model-invocation: true
---

# Check the content-work setup

The person running this is on the content team and may not be a developer. Use plain language, say what each check is for, and give one concrete next step for anything that fails. Guide: `docs/content/setup.md`.

**This skill only checks.** Don't install system software (Node.js, R, git, gh) yourself: give the link and let the person install it, since it may need IT approval. You may offer to run `npm ci` or install R packages, after the person agrees.

## Never show the Azure token

`PBTA_SAS_TOKEN` grants access to the source data. Never print it, read `~/.Renviron`, list environment variables, or run R one-liners (`Rscript -e`). Only ever check _whether_ it is set, with the script below. `.claude/settings.json` blocks the common ways of showing it; don't look for others. If the person pastes a token into the chat, tell them it is now in the chat history and they should create a new one (see the preparation repository's `docs/renewing-the-sas-token.md`).

## Checks

First ask what the person will work on: **pathway descriptions only**, or **benchmark data too**. Pathway descriptions need checks 1–5. Benchmark data also needs checks 6 and 7 (R, the Azure token and the preparation repository); skip those for pathway descriptions only, and don't report them as missing.

Run them in this order, then show a short table: check, result (OK / needs fixing / not needed), what to do.

1. **Node.js** (runs the import scripts): `node --version`. It must meet `engines.node` in `package.json` (at least 22.22.0 today); `.nvmrc` names the exact version the project is tested with. Missing or older: install the current Node.js 22 LTS from https://nodejs.org/en/download.
2. **This project's packages:** check that `node_modules` exists. If not, offer to run `npm ci`. It takes a minute or two.
3. **git** (saves and shares changes): `git --version`, and `git remote get-url origin` should point to `RMI/tpr`.
4. **GitHub CLI** (opens pull requests): `gh --version` and `gh auth status`. Not signed in: the person runs `gh auth login` themselves and follows the prompts (GitHub.com, HTTPS, log in with a web browser).
5. **Your name on commits** (says who made each change): `git config user.name` and `git config user.email` must both print something, and the email must be one GitHub links to the person. If either is missing, git refuses to save the change at the very end of `/add-pathway-description`. If the email isn't linked, the change is saved, but GitHub doesn't show it as the person's. Check the email this way:
   - Run `git config --show-origin user.email`. If it comes from this folder's `.git/config` rather than the global `~/.gitconfig`, that local value wins. Check that one, and if it is wrong the person removes it with `git config --unset user.email` (run in this folder).
   - A GitHub noreply address (ending in `@users.noreply.github.com`) must be `<id>+<login>@users.noreply.github.com`, or `<login>@users.noreply.github.com` for an older account, for the values `gh api user --jq '.login, .id'` prints.
   - Any other address must be on the person's GitHub account: `gh api user/emails --jq '.[] | select(.verified) | .email'` lists them. `gh auth login` doesn't grant that permission, so the call is usually refused. Then suggest the noreply address instead. If they want to keep this address, they can check it at https://github.com/settings/emails, or run `gh auth refresh -h github.com -s user:email` themselves so you can try again.

   If the name or email is missing or wrong, fix it:
   - Ask for the name they want on their changes, usually their full name. `gh api user --jq '.name'` may already have it.
   - For the email, recommend their private GitHub address: it always works, and keeps their own address private. Get their login and number with `gh api user --jq '.login, .id'` and write `<id>+<login>@users.noreply.github.com`, e.g. `12345678+ana-example@users.noreply.github.com`. Any other address on their GitHub account works too.
   - Give them the two lines to run themselves, filled in. Put each value in single quotes, as below, so the shell takes it as plain text (a name can hold characters such as `$` or `"`). Write a single quote inside a value as `'\''`, e.g. `'Ana O'\''Brien'`.

     ```sh
     git config --global user.name 'Ana Example'
     git config --global user.email '12345678+ana-example@users.noreply.github.com'
     ```

     Then run `git config user.name` and `git config user.email` again to check.

6. _Benchmark data only._ **R and its packages, the Azure token and the TPR path** (prepare benchmark data), with the check script next to this skill:

   ```sh
   Rscript .claude/skills/content-setup/check-r.R
   ```

   Ignore the tidyverse start-up lines in the output.
   - **R version:** the pipeline is tested with R 4.4.2. A newer R 4.x usually works, so treat it as OK and only mention that it is untested. R missing, or older than 4.4.2: install R 4.4.2 using the links in the preparation repository's README ("One-time setup").
   - **Missing R packages:** offer to install them, and after the person agrees run `Rscript .claude/skills/content-setup/check-r.R --install-missing`. It takes a few minutes.
   - **Azure token set: FALSE:** the person adds `PBTA_SAS_TOKEN=<their token>` to the file `.Renviron` in their home folder, then opens a new terminal or restarts the app. They can open the file from R with `file.edit("~/.Renviron")`. They edit it themselves; you can't read or change it. No token yet: see `docs/renewing-the-sas-token.md` in the preparation repository, or ask a developer.
   - **TPR_REPO_PATH** must be this folder's full path (compare with `pwd`). Blank or different: the person adds or corrects `TPR_REPO_PATH=<this folder>` in the same `.Renviron` file. Give them the exact line to add.

7. _Benchmark data only._ **The preparation repository** (`RMI/tpr_benchmark_data_preparation`): look for it next to this folder (`../tpr_benchmark_data_preparation`). If it isn't there, ask where it is, and put that path in single quotes in every command (stop if it contains a single quote). Not cloned at all: offer to run `git clone https://github.com/RMI/tpr_benchmark_data_preparation.git` next to this folder. Then check:
   - `git -C '<path>' remote get-url origin` must be `https://github.com/RMI/tpr_benchmark_data_preparation.git` (or the same repository over SSH, `git@github.com:RMI/tpr_benchmark_data_preparation.git`). Anything else: stop and ask a developer. The benchmark skill runs R code from this folder while the token is available, so it must be the real repository.
   - `git -C '<path>' status -sb`: it should be on `main` with no changed files. Anything else: say so and ask a developer before changing it.

A token that is set can still have expired. Only a run shows that: the add-benchmark-data skill explains the message.

## When everything is OK

Say the computer is ready for what they'll work on. Suggest the next step: `/add-pathway-description` for a pathway description, `/add-benchmark-data` for benchmark data, and remind them that Claude will ask before running some commands: they can approve each one after reading what it does.
