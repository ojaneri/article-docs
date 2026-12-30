# Reports: merit, AI-style marks, similarity

Three PDF reports with one layout: a summary on the first page, then the paper's own text paragraph by
paragraph with a coloured bar and a score on the right. Red is a criticised or removed passage, blue is a
proposed or inserted one.

The scripts are in `../reports/`. They need Python 3.10+ and nothing else, except Chrome, Edge or Chromium to
write PDF (give an `.html` output name to do without) and `pdftotext` to read PDF. Input: `.tex` (compile first,
so that the `.aux` and `.bbl` beside it resolve references), `.docx`, `.md`, `.txt`, `.pdf`. `--lang pt` writes
the report in Portuguese. The scripts send nothing anywhere.

## Merit report

```bash
python article-docs/skills/reports/merit_report.py prepare paper.tex work --venue "Journal X"
# one reviewer per file in work/prompts, each with a clean context and work/paper.md → work/reviews/R0.json …
python article-docs/skills/reports/merit_report.py collect work
# the lead checks and edits work/findings.json
python article-docs/skills/reports/merit_report.py report work -o merit-report.pdf
```

1. Append the rendered text of the PDF (tables, captions, references) to `work/paper.md`. Without it the
   reviewers cannot test a claim against a table. Check that no author name is left if the review is anonymous.
2. R3 (numbers) and R4 (references) need tools: files for one, the web for the other. The rest only read.
   Use models from more than one family, and say in `work/panel.json` which model answered each role.
3. Ask again when a reviewer returns no findings, restates the paper or sends broken JSON. Do not repair the
   content yourself. Drop any advice to relax a criterion fixed before the measurement. Say in `note` what was
   discarded.
4. **The lead checks every finding at its source** (data, code, cited paper) before the report: merge duplicates,
   set `status` and write in `check` how it was checked. Unchecked findings are printed as such.
   Misaligned tables and stray symbols are usually artefacts of text extraction: look at the PDF first.
5. The report changes nothing in the paper. Apply corrections as `VIRTUAL-REVIEWERS.md` §5 says.

## AI-style marks

```bash
python article-docs/skills/reports/ai_marks_report.py paper.tex -o ai-marks.pdf                        # marks only
python article-docs/skills/reports/ai_marks_report.py paper.tex --revised revised.tex -o ai-marks.pdf  # with the edits
```

- Write the revised version in a separate file and keep every number, citation, equation, table and hedge.
  Then have a reader with a clean context compare both versions for changes of meaning: rewording does cause them.
- The built-in list is general. Add the habits you see in this text with `--rules`. A list written while
  revising makes the revised version look better than it is; say so when you quote the drop.
- The percentage is the share of words in marked sentences. It is not a probability of AI authorship and
  predicts no detector. Rewording does not replace the disclosure of AI use: see `ai-use-disclosure`.

## Similarity

```bash
python article-docs/skills/reports/similarity_report.py paper.tex --sources references/ ../companion/main.tex -o similarity.pdf
```

- Give it the documents that can really overlap: the companion paper, earlier versions, theses, preprints and the
  cited papers you have as files. It compares with those files only; a low index does not predict Turnitin.
- `--words` sets the shortest run that counts (default 6); `--skip-quotes` leaves out quotations.
- Read each match. Method descriptions shared with your own earlier paper need a citation or a rewrite; names of
  standards and stock technical phrases need nothing. Files that could not be read are listed: they were not compared.
