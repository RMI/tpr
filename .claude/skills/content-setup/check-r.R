# The R side of the content team's setup check (#1164), run by /content-setup:
#
#   Rscript .claude/skills/content-setup/check-r.R
#   Rscript .claude/skills/content-setup/check-r.R --install-missing
#
# It says whether the Azure token is set, never what it is. Running R this way,
# from a file, lets .claude/settings.json deny `Rscript -e` one-liners, which
# could print the token.

packages <- c("AzureStor", "tidyverse", "readxl", "writexl", "jsonlite", "knitr")

missing_packages <- function() {
  installed <- vapply(packages, requireNamespace, logical(1), quietly = TRUE)
  packages[!installed]
}

missing <- missing_packages()
if ("--install-missing" %in% commandArgs(trailingOnly = TRUE) &&
      length(missing) > 0) {
  install.packages(missing, repos = "https://cloud.r-project.org")
  missing <- missing_packages()
}

cat("R version:", as.character(getRversion()), "\n")
cat("Missing R packages:", if (length(missing) > 0) missing else "none", "\n")
cat("Azure token set:", nzchar(Sys.getenv("PBTA_SAS_TOKEN")), "\n")
cat("TPR_REPO_PATH:", Sys.getenv("TPR_REPO_PATH"), "\n")
