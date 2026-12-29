# Analyse, compare and messages

Read it before analysing or comparing listings, a question on a listing or on the market, or a message received or
to write (an offer, questions, a visit, a reply, a reminder, documents). `immo.mjs` means `node "${CLAUDE_SKILL_DIR}/engine/immo.mjs"`, as in SKILL.md; the credits rule and the
assisted mode are SKILL.md's.

Contents: the notes (the dossier's memory) · analyse and compare (`show`, `market.json`, the verdict) · messages and the conversation (one received, one to write) · the conversation's documents (a summary, a question) · a parcel (`cadastre`) · `market.json`

## The notes: the dossier's memory

A listing's `notes` (in `show`, the dossier's « Mes notes ») hold what the user and earlier sessions learned of it:
documents read, visits, calls, the agency's answers, decisions and their reasons, what is left to ask.

- Before any answer or work on a listing (a question, an analysis, a comparison, an offer, a message, a visit, its
  documents), read its notes first; for a comparison, each one's. Build on them (« d'après vos notes »), never ask the
  user again what they answer, and say so when something new contradicts them.
- After an answer that brings something lasting, keep it there without asking, and end the answer with « Ajouté à vos
  notes ». Lasting: a summary of documents or an answer found in them, what the user tells of a visit or a call, an
  answer of the agency or the seller, a decision and why, an offer made or refused, a figure checked (the real charges,
  the surface). Not what the dashboard computes (`review`, the score, the negotiation range), nor what the notes already
  hold. Write it to a file in the scratchpad and run `immo.mjs note -p <slug> --id <id> --file <file>`: it is added
  after the notes, never over them.
- Its form, always Markdown (the dossier renders it; `note` refuses a text that does not start with its heading):
  - `## <Subject> (<date>)` (`## Résumé des documents (11/11/2026)`, `## Visite (14/11/2026)`, `## Réponse de
    l'agence (15/11/2026)`), then, for documents, `*Sources : <names>*`;
  - a `### ` heading per part when there are several, in sentence case (`### Travaux votés ou à venir`, never in
    capitals);
  - `- ` items, a detail two spaces deeper; an item's subject in bold before its colon (`- **Toiture du Clos 3** : …`);
    each fact's source in parentheses (« PV AG 2025, p. 3 », « appel du 15/11 »);
  - only when something is left to ask the seller or the agency: last, `### À demander`, one box each (`- [ ] …`),
    none already open in the notes. No such part otherwise. `note` gathers every « À demander » into one, `## À
    demander`, at the very end of the notes: your entry lands before it, what is left to ask stays last.
- A box answered (a message received, a document, what the user says): `immo.mjs note -p <slug> --id <id> --check
  "<start of the question>"` ticks it (refused when no open box, or several, start so: give more of it), and the
  answer goes in an entry of its own. The user ticks boxes in the dossier too, and can put back any earlier version of
  the notes (« Restaurer » in its history, a side-by-side diff of what goes and what comes back; each change is a
  .diff in `notes/<listing id>/`, see search-files.md).

## Analyse and compare

`immo.mjs show -p <slug> --id <id[,id…]>` prints, per listing, what the dashboard computes:
- its `type`, and the market badge against the sold unit price of that type (`reference.scope` says which: recent zone,
  zone or commune);
- `favorite`: the user starred it in the dashboard. « Mes favoris » are the listings where it is true;
- `labels`: the user's free labels from the dashboard (« coup de cœur », « à rappeler »…): « mes biens à rappeler »
  are the listings carrying that label;
- `review`: the strong points and the points to watch (each with its source) and the questions to ask;
- `score`: out of 100, each part (price, budget, energy, transport, travel, outdoor) and its weight;
- `rent`: the rent of the same home, the owner's monthly cost, the gross yield, and the years before buying beats
  renting (null: renting stays cheaper over the loan); `budget.works`, the work a DPE E, F or G calls for;
- `contacts`: who sells it and the people the user added to the conversation, each with a `role` (« frère de la
  vendeuse, indivisaire », « notaire »), phone and email;
- `messages`: its conversation with them, in order, `to` naming the other side (who wrote it, or who it goes to, a list
  when several): `from: me` (yours and the user's, a draft until
  `sent_at`) or `from: them` (received: a reply the user pasted, a call summed up), with `channel` and `amount`, and
  `documents[] { id, name, size, type, path }` (the files it carries, `path` to read them; `type` below);
- the negotiation range and its reasons;
- the days online, the drops already made;
- the budget against the profile (total, loan, monthly payment, debt ratio, HCSF 35 %, down payment needed);
- the building: the registry DPE, the condominium, the risks, the sales in the same building;
- what is within 500 m, and the travel times.

For a question on the market itself, read the search's `market.json` (« `market.json` » below): per type the
price trend over 1 and 3 years, the prices by number of rooms, the streets around with their median and its move, and
`context` (the DPE classes of the zone, the property tax rate against France's, the homes authorised each year).

`immo.mjs enrich -p <slug> --id <id>` fetches the building data again. A Stream Estate listing has no address, only a
point (`location.accuracy`: `PRECISE` at the house number, `NEIGHBORHOOD` around it).

Answer with the numbers, then a plain verdict. Below, at or above the market of its type, and why. What to check at the
visit: start from `review` (its points to watch and questions), the DPE against the registry, the condominium, a G or F
(it can no longer be let from 2025 or 2028), the risks. The negotiation margin, as a range.

## Messages and the conversation

Each listing keeps one conversation with the agency, the seller and anyone else who writes (a brother, a notary). The user
adds what they receive in the dossier (« Ajouter un message »: a reply pasted, a call summed up), or pastes it to you.

**A message the user received** (« l'agence m'a répondu… », a call): add it to the conversation as they give it,
`immo.mjs message -p <slug> --id <id> --from them --to "<who wrote it>" [--channel email|sms|phone|visit] [--amount <€ proposed>] [--date
<iso>] [--attach <document>]… --file <file>`, and say so in one line. `--attach` (once per file: PDF, image, Word, Excel,
text, 25 MB at most) copies a document the user gave you into the search; with documents, the text is optional.
What it answers or brings that lasts goes in the notes too (« The notes » above): a box answered is ticked.

**Its author**: `--to` is their name as `contacts` writes it (without it, the message goes under the first contact's).
Someone who is not there yet: first `immo.mjs contact -p <slug> --id <id> --name "<who>" [--role "<their role>"] [--email
…] [--phone …]`, with what the message or the user says of them only, then the message. The same command on a known name
completes it. Name or author unclear: ask.

Each document has a `type`, the one the user chose or the one its name says (`other` when it says none): `ddt` (the
whole diagnostics file), `dpe`, `asbestos`, `lead`, `electricity`, `gas`, `termites`, `risks`, `carrez`, `sanitation`,
`minutes` (PV d'AG), `charges`, `pre_sale` (pré-état daté), `rules`, `summary` (fiche synthétique), `logbook`,
`works_plan`, `tax`, `deed`, `plans`, `invoices`, `energy_bills`, `urbanism`, `boundary`, `other`. When you read one
whose type is wrong or `other` (« scan001.pdf » that is a PV d'AG), set it: `immo.mjs document -p <slug> --id <id>
<doc id> <type>`.

**A message to write**, when the user asks for one or a `[message]` item of the dashboard does:
- `contact`: a first contact, to open the conversation (the property may interest the user);
- `offer`: an offer;
- `question`: the questions for the agency;
- `visit`: a visit request;
- `reply`: an answer to the last message received;
- `follow_up`: a reminder of the last message sent that got no answer;
- `documents`: a request for the documents (full diagnostics, the minutes of the last 3 general meetings, the
  statement of charges, the property tax notice, the pre-sale statement).

1. `immo.mjs show -p <slug> --id <id>`: the whole conversation first (what was offered, answered, promised, and by whom),
   then the negotiation range, the review, the sales of the street, the notes.
   Who it goes to: the item's `à`, else who wrote last (a reply), who left the last message unanswered (a reminder). To
   several, greet each. « Madame » or « Monsieur » only when the conversation or a role says it (« frère »), else
   « Bonjour, ». Never write as if one had read what only another received: check each message's `to`, and sum it up when
   it matters. When the roles or the notes say several own the property (an indivision, a couple), an offer needs
   each one's agreement: address it to all of them, or tell the user who is missing.
2. Write it in French, short and polite, from those facts only, following on from the conversation:
   - an offer: its amount inside the negotiation range unless the user gave one; ask in one AskUserQuestion when neither
     is clear (the range's low end first). Two or three arguments the data backs (time online, drops, DPE and works,
     sales of the street), the financing in one line, how long it stays valid (10 days by default). Designate the
     property with its parcel when the listing is placed at its address: `immo.mjs cadastre -p <slug> --id <id>` prints
     the line to use (« cadastré section DN n° 68, pour une contenance de 9 a 90 ca »; a flat's is its building's,
     with « lot n° … » left for the seller to fill), « sous réserve de vérification sur le titre de propriété »;
   - a first contact: an email built from the item's modules, in this order, each left out when the item does not give it:
     1. the property as its listing names it (type, surface, town, its reference and the portal when known, the asking
        price): an agency handles many listings;
     2. `me présenter` (project, situation, timing) in one sentence: what makes the user a buyer to call back;
     3. `financement` in one line, never a figure (no budget, down payment nor income);
     4. `questions`, a short list, each fitted to the property (a house outside a condominium has no charges nor votes:
        only its property tax and works); « les 2 questions les plus utiles de la synthèse »: the two of
        `review.questions` that matter most before a visit;
     5. `demander` (still for sale, a call, a visit; none given: whether it is still for sale), with `créneaux`: « leurs
        disponibilités » asks for theirs, the others offer the user's;
     6. the signature (`signer`).

     `formule` sets the length: `juste un appel` 2 to 4 lines (the property, then when to talk, nothing else), `standard`
     5 to 8, `complet` 8 to 14. No `formule` (asked in the chat): standard. The user's interest as possible, never a
     commitment: never « j'accepte », « je suis d'accord pour ce prix », « je le prends ». An answer accepting the firm
     price of a listing without reserve can make the sale (Cass. 3e civ., 8 octobre 2026, n° 25-10.100). Never the
     budget, an opinion on the price or a negotiation argument: they come with the offer. Never a document of the
     user's (ID, payslips, tax notice): they come with the offer, through the notary or the agency;
   - a reply to a counter-offer: where it stands against the range and what the seller said;
   - questions or documents: those of `review.questions` that still matter and the open boxes of the notes (« À
     demander »), minus what the conversation already answered and the documents it already holds (their `type`; a `ddt` holds every diagnostic). The dashboard's item
     may list them (« : 1) … 2) … », « des documents suivants : … »): ask those, minus what is already there.

   What the item adds after « ; » is the user's and comes first: `à` (who it goes to, each « name » and role; « Propriétaire / Agence »: the agency or seller without a name), `formule`, `demander`, `créneaux`, `me présenter` and
   `questions` (a first contact), `montant` (the offer's amount, or a counter-offer in a reply), `validité` (days),
   `financement`, `disponibilités` and `précisions` (a visit), `questions en plus`, `consigne` (how to write it), `signer`.

   An email starts with its subject, alone on the first line, `Objet : <subject>`, then a blank line and the body:
   the dossier shows the subject apart and copies each on its own (« Copier l'objet », « Copier le message »). `signer`
   (any message: the buyer's name, phone, email from the dashboard's profile) signs it, the name then the phone and
   the email under it. Never sign with a name the user did not give.
3. Give the text in your answer, ready to copy. You never send anything: the user does.
4. Always ask, in one AskUserQuestion, whether to add it to the listing's conversation: « Oui, en brouillon » first,
   then « Oui, je l'ai déjà envoyé » and « Non ». On a yes, write it to a file in the scratchpad and run
   `immo.mjs message -p <slug> --id <id> --kind <kind> [--amount <€>] [--to "<who>"]… [--sent] --file <file>` (`--to` once
   per person, their names as `contacts` writes them; `--sent` for « déjà envoyé »). The dossier shows it in « Conversation », a draft with « Marquer envoyé » (« Copier le texte »
   in its « ⋯ »); an offer marked sent moves the listing to « Offre faite ».

## The conversation's documents

The user joins documents to the conversation (the dossier's « Ajouter un message », or you with `message --attach`): diagnostics,
minutes of general meetings, a statement of charges, a tax notice, a pre-sale statement, plans. A `[documents]` item
names some by their name, type and id:
- `résumé pour <id> … : « <name> » (<doc id>), … ; points : … ; consigne : …`: summarise them;
- `question pour <id> … : « <name> » (<doc id>), … ; question : …`: answer the question from them.

1. `immo.mjs show -p <slug> --id <id>`: each document's `path` in `messages[].documents`. Read each one named, whole
   (a PDF a few pages at a time). A Word or Excel file you cannot read: say so and ask for a PDF.
2. Answer in French from what they say only. Each fact with its source: the document and its page (« PV AG 2025,
   p. 3 »). A summary: what matters to a buyer first, then by document: the works voted or to come and the
   share of this lot, the charges and the arrears, the procedures (unpaid charges, disputes with the syndic or a
   neighbour), what differs from the listing (surface, DPE, charges against `show`). The `points` and the `consigne`
   come first. A question: the answer, then where it is written; « les documents n'en disent rien » when they do not.
3. Keep it in the notes, without asking (« The notes » above): `## Résumé des documents (<date>)` or `## Question sur
   les documents (<date>)`, then `*Sources : <names>*`, the parts as `###`; an « À demander » only when the documents
   leave something to ask. A box they answer is ticked.

## A parcel

`immo.mjs cadastre <IDU | lon,lat | address>` (or `-p <slug> --id <listing>`, the parcel at the listing's point; `--json`
for everything) prints, free, what the open data says of a parcel: IGN's record and its designation for a deed or an
offer, the urban plan (document, zone, prescriptions, informations, public easements), its buildings (BDNB: year,
levels, homes, footprint, DPE classes, clay hazard, near a historic monument), its condominium, the categories of the
legal persons holding rights on it (never a name), the DPE and audits of its addresses, its permits of the last 12
months, DVF's mutations on it, its risks, and the sources that failed. The dashboard's « Cadastre » tab shows the same.

A parcel's study (a `[parcelle]` item, « que vaut ce terrain », « peut-on construire ») answers, in French, from those
facts only:
- what the zone allows: its type (U urban, AU to urbanise, A farming, N natural; RNU: the national rules), the
  prescriptions that bind (height, setbacks, social mix, heritage), the easements (a PPR, a monument's surroundings: the
  Architecte des Bâtiments de France's opinion). Name the zone's rules document (its GPU link) as the one that decides,
  and never assert a building right the data does not show;
- the land: its contenance, the buildings' footprint and share of it, the free part; several parcels together for an
  « étudier ensemble » item;
- the market: its mutations (a whole building, a plot, flats), the street's and the commune's sales of land and homes
  (`show`, `market.json`), a price per m² of land only from sales of plots;
- the building, its energy (DPE classes, audits), its risks, the permits filed on it;
- what to check before buying: the title, a surveyor's boundary (bornage) for a plot, a certificat d'urbanisme
  opérationnel to build, the condominium's documents for a flat.

## `market.json`

- `market.json`:
  - `dvf.<type>` for each type of the search: `{ commune, zone, street, recent, years, trend, by_rooms, streets,
    points[] }`. Each of the four first is a stats object: `count`, `median_ppm2` (the unit price: € per m², of land
    for a plot, € a lot for a parking), `q1`, `q3`, `median_price`, `median_area` and `by_quarter[]`;
    - `trend { zone, commune }`: each `{ to, median_ppm2, y1, y3 }`, the median of the last 12 months (to the newest
      sale) and its move against the 12 months one and three years before (0.05 = +5 %), null under 10 sales a side;
    - `by_rooms { scope: recent|zone, rows[] { rooms, count, median_price, median_area, median_ppm2 } }`: 5 stands for
      5 and more, 3 sales at least a row; the zone's last two years, or its five when they hold under 30 sales;
    - `streets[] { code_voie, name, count, median_ppm2, point, change, distance }`: the commune's streets with 5 sales
      or more, the 40 nearest to the zone's center; `change` is the last two years against the years before;
  - `context { dpe, tax, housing }`, each `{ error }` when its source failed:
    - `dpe { scope: zone|commune, flat, house }`: the count of ADEME DPE per class, one per home, within the zone's
      radius of its center (a circle or a street), else in the commune;
    - `tax { year, city, commune, epci, epci_name, total, waste, france }`: the property tax rates in %, `total` with
      the syndicates and GEMAPI, `waste` the household waste tax apart, `france` the average weighted by population;
    - `housing { release, years[] { year, authorised, started } }`: the homes authorised and started (Sitadel);
  - `rent { year, flat, flat_small, flat_large, house }`: the carte des loyers of the commune, each `{ per_m2, low,
    high, scope, observations }` (€ per m² a month, charges included);
  - `alsace_moselle`;
  - `stream { type, median, average, series { "2026-10": … } }`: the asking €/m² of the zone's listings over two
    years, filled by `market` for the search's first type.
