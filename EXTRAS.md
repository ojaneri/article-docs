# Extras: plan, manifest, package, ledger, refcheck, build, anon, methods

Eight commands in `bin/extras.mjs`. Zero dependencies. They exist because of what went wrong in
real papers: a baseline nobody measured before the bench was dismantled, numbers that no one could
trace to a capture, a data package assembled by hand, review rounds that reopened settled findings,
references that did not match their records, page limits discovered late, and author names left in
files sent to outside reviewers. The frozen-plan, provenance, evidence-package and findings-ledger
ideas follow the design of K-Dense BYOK.

| Command | What it does |
|---|---|
| `plan new <id>` | Writes `plans/<id>.plan.json`, pre-filled with the ids found in `claims/`. List every measurement, baselines and controls included. |
| `plan freeze <id>` | Refuses while any `TODO` remains. Records the plan in a hash-chained log. Cannot be frozen twice. |
| `plan done <id> <m> --evidence <file>` | Records the evidence file and its SHA-256. |
| `plan deviate <id> <m> --reason "…"` | Records why a measurement will not exist. The claim it supported is limited by that reason. |
| `plan check <id>` | Exit 1 while a required measurement has no evidence or deviation, or if evidence changed or the log was edited. Run it **before dismantling the bench**. |
| `manifest record --cmd … --in … --out …` | Hash-chained log of processing steps. |
| `manifest map-numbers <numbers.tex> --script s --in raw…` | Maps every `\newcommand` key to its script and raw inputs (files or directories). |
| `manifest check [numbers.tex]` | Lists unmapped numbers and any script or input changed since it was mapped. |
| `package <dir> --credits "…" [--tar f]` | `CREDITS.md` (required), `SHA256SUMS`, `ro-crate-metadata.json`, `verify.sh`. Never uploads or publishes. |
| `review ledger add "<finding>" --verdict v` | Verdicts: `applied`, `rejected-misread`, `rejected-other`, `needs-experiment`, `open`. A rejection needs `--reason`. |
| `review ledger seen "<text>"` | Finds similar earlier findings so a round does not reopen them. |
| `review ledger stop-check` | Exit 1 while text-fixable findings are open; otherwise says to stop reviewing and plan experiments. |
| `refcheck run <refs.bib>` | Crossref, then the DOI resolver (DataCite DOIs do not live at Crossref), compares title, year and first author. |
| `refcheck context <refs.bib> <main.tex>` | Writes `references/refs_to_check.md` for a reading agent: does each work support its sentence? Existence is not support. |
| `build <main.tex> [--pages-max N]` | pdflatex, bibtex, pdflatex ×2 with `--texbin` or `ARTDOCS_TEXBIN`; pages, errors, undefined citations, spill lines. Limit from `venue/` if not given. |
| `anon <paper.pdf> --names "A,B"` | Removes author lines, reports remaining names or surnames. |
| `methods [--out f]` | Methods draft from frozen plans, provenance and experiments. Unmeasured work is written as planned. |

Not done: the K-Dense "watchdog" (a second model reviewing work as it happens) needs a model
gateway, which this zero-dependency CLI does not have. Record the producing and reviewing model in
the ledger (`--producer-model`, `--model`) so a round can be shown to use different ones.
