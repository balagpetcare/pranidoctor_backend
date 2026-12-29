# Heat-cycle reference data (draft — pending veterinary review)

This folder is **not production data**. Every file here is a researched starting
point so Dr. Balaji can review, correct and approve real values from the admin
screen that is being built for `GET/PUT /admin/settings/heat-cycle`
(`src/legacy/web/lib/admin-farm-ops/heat-cycle-settings-service.ts`).

Nothing in this folder is read by any live code path yet. The admin form may
use these files to pre-fill its inputs, but the application's own gating rule
(`heatCycleUsable()` in `../heat-cycle.rules.ts`) only treats a setting as
usable — i.e. only then will a farmer see a "likely next heat" reminder —
once an admin has explicitly saved it with `status: "VERIFIED"`. Importing
these JSON files into the database, or flipping their status, is **not**
something application code should do automatically. A human (Dr. Balaji)
must open the admin screen, check/edit each number and checklist item against
his own clinical judgement, and save it himself.

## Species covered

Only species that (a) exist in our `AnimalSpecies` catalog
(`prisma/seed-data/animal-catalog.json`) as individually profiled farm
animals, and (b) actually have an estrus/"heat" cycle relevant to AI
(artificial insemination) breeding:

- `cow.json` — COW (dairy/beef cattle, indigenous + crossbred)
- `buffalo.json` — BUFFALO
- `goat.json` — GOAT (practically all Bangladeshi goats are Black Bengal)
- `sheep.json` — SHEEP

**Not covered, intentionally:**
- Poultry (chicken, duck, pigeon) — these are not kept as individually
  profiled `Animal` records in this system (see the comment in
  `prisma/seeds/animal_catalog.seed.ts`: "Flock-reared birds are
  intentionally not here"), and poultry reproduction is an egg-laying/
  incubation cycle, not an estrus "heat" cycle that an AI technician
  service applies to. Adding a fabricated "heat cycle" for them would be
  biologically wrong, not just out of scope.
- Dogs, cats, rabbits, other pets — they do have estrus cycles, but there
  is no AI-technician service offered for them in this product, so a
  heat-cycle setting for them has no use yet. Can be added later if the
  business ever needs it.

## File shape

Each species file matches the `HeatCycleSetting` shape used by
`heat-cycle.rules.ts` plus extra reference-only fields the admin form can
show as context (clearly marked "reference only", not sent to the save API
as-is):

```jsonc
{
  "speciesCode": "COW",            // matches AnimalSpecies.code
  "breedFamilyCode": null,         // species-wide default; breed-specific
                                    // overrides can be added later if needed
  "status": "PENDING_REVIEW",      // NEVER set to VERIFIED by seed/import code
  "avgCycleLengthDays": null,      // left null on purpose — see draft* below
  "symptomChecklist": null,        // left null on purpose — see draftSymptomChecklist
  "draft": {
    "avgCycleLengthDays": 21,
    "cycleLengthRangeDays": [18, 24],
    "heatDurationHours": [12, 18],
    "gestationDays": 283,
    "symptomChecklist": [ { "code": "...", "labelBn": "...", "labelEn": "..." } ],
    "notes": "Bangladesh-specific caveats, e.g. silent heat in buffalo.",
    "sources": [ "Author (Year). Title. Journal/Institute." ]
  }
}
```

The top-level `avgCycleLengthDays`/`symptomChecklist` are left `null` and
`status` is `PENDING_REVIEW` so that, if anyone were ever careless enough to
load this file's top-level fields straight into the `HeatCycleSetting`
table, the result is still safely gated off (matches `DEFAULT_HEAT_CYCLE_SETTING`).
All the researched numbers live under `draft`, which the admin UI should
read to pre-fill its form fields — and only a human Save action (through the
existing PUT endpoint, after the admin reviews/edits) should ever write a
real `avgCycleLengthDays` / `symptomChecklist` / `status: VERIFIED` into the
database.

## Sourcing

Values combine standard veterinary reproduction references (cycle length,
heat duration, gestation length are well-established, slow-changing
physiology — not something that goes stale) with Bangladesh-specific studies
where they add real local context (e.g., Black Bengal goat seasonal
variation, buffalo "silent heat" prevalence in BD herds). Full citations are
in each file's `draft.sources`. These are starting numbers for review, not a
substitute for Dr. Balaji's own clinical experience — he should feel free to
override anything here.
