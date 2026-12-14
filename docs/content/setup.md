# Setting up your computer for content work

You do this once. Afterwards you can add pathway descriptions and benchmark data with Claude's help. Pathway descriptions need only Node.js, git, GitHub and Claude; R and the Azure token are for benchmark data. Allow about an hour. Some installs may need IT approval, so ask early.

## What you need

| What                               | What it's for                           | Where to get it                                                                                                                     |
| ---------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Claude desktop app                 | Runs the guided steps (the "Code" tab)  | https://claude.ai/download                                                                                                          |
| Node.js 22                         | Runs the import and the checks          | https://nodejs.org/en/download (the LTS version)                                                                                    |
| git                                | Saves and shares your changes           | Mac: comes with Xcode command line tools, installed on first use of `git`. Windows: https://git-scm.com                             |
| GitHub CLI (`gh`)                  | Opens pull requests                     | https://cli.github.com                                                                                                              |
| GitHub access                      | Write access to `RMI/tpr`               | Ask a developer                                                                                                                     |
| R 4.4.2 or newer, and its packages | Prepares benchmark data                 | See "One-time setup" in the [preparation repository's README](https://github.com/RMI/tpr_benchmark_data_preparation#one-time-setup) |
| An Azure SAS token                 | Lets R download the source publications | See `docs/renewing-the-sas-token.md` in the preparation repository, or ask a developer                                              |

## Steps

1. Install the tools above.
2. Sign in to GitHub from a terminal: run `gh auth login` and follow the prompts (GitHub.com, HTTPS, log in with a web browser).
3. Download both repositories into the same folder, e.g. `Documents/git`:

   ```sh
   git clone https://github.com/RMI/tpr.git
   git clone https://github.com/RMI/tpr_benchmark_data_preparation.git
   ```

4. Tell R where things are. Open the file `.Renviron` in your home folder (in R: `file.edit("~/.Renviron")`), add these two lines, save, and restart the Claude app:

   ```sh
   PBTA_SAS_TOKEN=<your token>
   TPR_REPO_PATH=<full path to the tpr folder>
   ```

   **Keep the token private.** Don't paste it into Claude or anywhere else. Claude is set up not to read this file.

5. Open the `tpr` folder in the Claude app's Code tab and type `/content-setup`. Claude checks everything above and tells you how to fix anything missing.

## Good to know

- **Claude asks permission before running most commands.** Read what each one does, then allow it. If something looks unexpected, say no and ask a developer. A few commands that only check things, or import data after you've confirmed in the chat, are pre-approved for this folder and run without asking. Anything that installs software always asks.
- **The token expires** every few months. When a run says so, create a new one and replace it in `.Renviron`.
