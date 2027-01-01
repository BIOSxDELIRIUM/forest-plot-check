# Forest plot check

Paste the table behind a forest plot. The page compares every row with the trial's own record on ClinicalTrials.gov, says where a standard error stands in the SD column, and shows how the pooled result changes.

Open `index.html` in a browser. It is one file, needs no installation and no server. Your table stays in the browser. Only the numbers and names of trials and papers go to ClinicalTrials.gov and Europe PMC.

## Input

One row per study, two groups: `study,nct,mean1,sd1,n1,mean2,sd2,n2`. Commas, semicolons, tabs and decimal commas work. A table copied from RevMan or from a PDF works too: weights, totals and subgroup titles are left out and listed. Without a header, use the study name followed by two sets of mean, SD, n (or n, mean, SD).

If the table has no trial numbers, add the review's number (`PMC…`). The tool reads its reference list and finds the paper behind each row by reference number, author and year, or the trial's name. Then it looks for a trial that lists this paper, for a trial number in the paper's abstract, and last for the trial's name or the sponsor's protocol code in the registry. A trial found in this last way is marked. `--no-search` switches it off.

## What it looks for

1. A standard error in the SD column.
2. Half of a 95% confidence interval in the SD column.
3. A lost minus sign.

Each finding says what it rests on. "Confirmed by the trial's own comparison" means that the record also gives the precision of a difference between groups, and that this fits only if the posted number is a standard error. Other findings rest on the interval posted for each group, or only on the words "Standard Error" in the record. In the last case the paper has to decide.

A correction is made only when the match is at least a hundred times less likely than one chance match in that record. Everything else is a question: few digits agree, the group sizes differ by more than a third, the sign is open, or the record seems to mix up SD and SE.

## Command line

```sh
node check.mjs examples/example_planted.csv --measure SMD --records examples/records
node check.mjs table.csv --measure MD --model random --pmc PMC123
```

Exit code 1 means a supported correction, 0 none, 2 bad input. `--json` prints everything. `--records DIR` works offline from saved records. The example uses three real trials; we put standard errors into two of its rows on purpose.

## How it was tested

Tested on 1 January 2027. An AI model wrote the code from a specification and 7 example reviews; the other tables were kept from it. We then repaired it twice. A fresh AI session of the same model family as the repairs, which had not seen the work, tried to break it by running it and found 12 faults. No other model family and no person outside the lab has checked it yet. All tests below were run again on the final version.

| Test | Result |
|---|---|
| 26 randomly chosen published reviews, 349 rows, only the table and the PMC number given, live | 211 rows could be compared: 196 recognised as correct, 4 corrected and 1 questioned, all five real errors that we had not known, 3 "check the sign", 6 spread not explained, 1 "the record may mix up SD and SE". No false alarm |
| 139 of those rows with a standard error planted by us | 138 noticed: 127 corrected, 11 shown as questions |
| The same rows with half an interval planted | 139 noticed: 125 corrected, 14 shown as questions |
| 112 rows with a minus sign removed | 66 corrected, 43 "check the sign", 3 missed |
| 24 reviews where we already knew of an error, 66 rows with a trial number | 57 noticed (55 corrected), 6 "the record may mix up SD and SE", 3 missed |
| The 7 example reviews, 22 rows | 22 corrected |
| 23,217 correct rows built from 182 real records, rounded to 0, 1 or 2 decimals | 0 blamed |
| 16,165 correct rows whose outcome is missing from the record | 2 blamed |
| 25,619 comparisons with unrelated trials | 0 blamed |
| 584 correct rows against records that are probably wrong themselves | 0 blamed |

Cautions about these numbers.

- We had found the errors in the 24 reviews by a similar comparison, so 57 of 66 is flattering.
- The limits for "few digits agree" were set with the help of the same records on which the two lines with 23,217 and 16,165 rows were counted. New records may do worse.
- Before the repairs the tool blamed correct tables in several situations: a wrong label in the record (51 of 84 rows), SDs printed with one digit, and another outcome of the same trial with similar numbers. We list them because other tools of this kind may have the same faults.
- The 584 rows were chosen because the record's own comparison contradicts its label. Where a record has no comparison, a wrong label can still mislead the tool.

## What it cannot do

- Four rows in ten are out of reach: the trial is not registered there or was not found, has posted no results, or the outcome is not in the record. "No finding" is not "correct".
- It does not see a wrong outcome, time point, dose or group. If the record holds that one too, the row counts as a match. Read the outcome and the group names beside each row. Swapped groups are not reported.
- A group size is questioned only if it differs from the record by more than 10%.
- Only means with SDs in two groups. No event counts, no ratios, no published differences, no geometric means, no results counted in eyes or teeth.
- A corrected SD is only as precise as the posted number. If the record gives a standard error of 0.1, the SD can be half or one and a half times the value shown; the tool prints that range. For adjusted means the conversion is an approximation.
- Crossover trials: their comparisons can confirm a label but not refute it.
- Pooling is DerSimonian–Laird or common effect, Hedges' g as in RevMan. Checked against an independent calculation on 400 random meta-analyses.
- A table of 30 rows takes about a minute, because every row is looked up.
- Before changing a table, open the record and the paper. The tool says nothing about whether a treatment works, and nothing about intent: these are copying errors.

## Related work

We found no other tool that compares the rows of a review with the trials' own records, and may have missed one. The closest: [repro-checker](https://github.com/mahmood726-cyber/repro-checker) recomputes ratio meta-analyses and checks that the cited trials exist. [statcheck](https://github.com/MicheleNuijten/statcheck) and GRIM test numbers inside one paper. INSPECT-SR is a questionnaire for the trustworthiness of trials. Pascal Wallisch has counted this kind of error in published meta-analyses (Zenodo 25713012, 25729104, 25748504, 25827366, 25827812, 25829286). Joshua Trommel reported standard errors labelled as SDs in 90 trials to the registry in October 2026.

## Tests

`node --test test.mjs`. `node build.mjs` rebuilds `index.html` from `core.mjs` and `page.src.html`.
