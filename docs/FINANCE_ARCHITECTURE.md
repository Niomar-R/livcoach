# Financiële architectuur

Dit document beschrijft de eigen facturatiemodule van LivCoach en de koppeling met externe boekhouding. Het is een ontwerp voor fase P7 (facturatie, vóór communicatie volgens D-075) en P9 (Moneybird). Het gaat over de facturatie van een onderneming aan haar klanten. De facturatie van het platform aan ondernemingen valt hierbuiten en wordt vastgesteld samen met de abonnementsprijzen (D-108).

Bron: [bron/PRODUCTFUNDAMENT.md](bron/PRODUCTFUNDAMENT.md), hoofdstukken 4.7 en 7.1. De tabellen staan in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §10. Beslissingsnummers verwijzen naar [DECISIONS.md](DECISIONS.md).

Dit document is geen fiscaal advies. De Nederlandse btw- en factuureisen moeten vóór de bouw worden vastgesteld en getoetst door iemand met fiscale kennis (D-103).

## 1. Uitgangspunten

- De factuur is eigendom van de eigen module (D-012). LivCoach is de bron; externe boekhouding ontvangt een kopie.
- Een uitgegeven factuur wijzigt niet meer (D-013).
- Alle berekeningen gebeuren in de backend (ontwikkelregel 6). De frontend toont bedragen die de backend heeft berekend en rekent zelf niets uit dat wordt opgeslagen.
- Elke financiële handeling is idempotent (D-024): tweemaal hetzelfde verzoek levert één resultaat.
- De module werkt volledig zonder externe koppeling. Een storing bij Moneybird of een betaalprovider blokkeert het aanmaken en uitgeven van facturen niet.

## 2. Levensloop van een factuur

```
concept ──uitgeven──▶ uitgegeven ──betaling──▶ deels betaald ──▶ betaald
   │                      │
   └─verwijderen          └─crediteren──▶ gecrediteerd (geheel of deels)
```

| Status | Sleutel | Wat mag |
|---|---|---|
| Concept | `draft` | Alles wijzigen en verwijderen. Heeft nog geen nummer. |
| Uitgegeven | `issued` | Inhoud ligt vast. Alleen betalingen en creditnota's kunnen eraan worden gekoppeld. |
| Deels betaald | `partially_paid` | Idem. |
| Betaald | `paid` | Idem. |
| Gecrediteerd | `credited` | Volledig tegengeboekt door een of meer creditnota's. |

Een concept is geen factuur. Het krijgt pas bij uitgifte een nummer, een datum en een vaste inhoud. Een concept kan daarom worden verwijderd zonder gat in de nummering.

## 3. Uitgeven

Uitgeven is één transactie. Slaagt een stap niet, dan gebeurt er niets.

1. Controleren dat het concept volledig is: ontvanger, minimaal één regel, geldige btw-tarieven, instellingen van de onderneming compleet.
2. Alle bedragen opnieuw berekenen in de backend.
3. Het volgende nummer ophalen uit `invoice_sequences` onder een rijvergrendeling en de teller verhogen (D-071).
4. De gegevens van afzender en ontvanger vastleggen op de factuur zelf, als kopie. Een latere wijziging van adres of bedrijfsnaam verandert de factuur niet.
5. Status naar `issued`, met `issued_at`.
6. Een event in de outbox plaatsen voor het genereren van de PDF en, indien ingeschakeld, voor synchronisatie.

Het genereren van de PDF gebeurt daarna in een worker. De PDF komt in de privé-opslag; `invoice_documents` bewaart de verwijzing en een controlesom. Dezelfde factuur levert altijd dezelfde PDF op, omdat alle gegevens op de factuur zijn vastgelegd.

## 4. Nummering (D-071)

- Doorlopend en uniek per onderneming. Afgedwongen met `UNIQUE (tenant_id, number)`.
- Een reeks per soort document: facturen en creditnota's hebben elk een eigen reeks.
- De opmaak is instelbaar per onderneming (voorvoegsel, jaartal, aantal cijfers). De teller staat per reeks en per jaar in `invoice_sequences`.
- Het nummer wordt toegekend in dezelfde transactie als de uitgifte. Mislukt de uitgifte, dan wordt de teller teruggedraaid en ontstaat er geen gat.
- Gelijktijdige uitgiften binnen één onderneming wachten op elkaar door de rijvergrendeling. Een databasesequence is hiervoor ongeschikt: die geeft bij een teruggedraaide transactie een nummer weg.
- Een onderneming die overstapt van een ander pakket kan de startwaarde van de teller instellen, eenmalig en vóór de eerste uitgifte in dat jaar.

## 5. Bedragen en btw (D-070)

- Bedragen zijn gehele getallen in centen, met een valutacode. De MVP rekent in euro.
- Per regel wordt vastgelegd: aantal, stukprijs, btw-tarief, btw-bedrag, regeltotaal. Het btw-tarief is een kopie van het tarief op het moment van uitgifte; een latere tariefwijziging raakt oude facturen niet.
- De factuur bewaart de totalen per btw-tarief en het eindtotaal. Die worden bij uitgifte berekend en daarna niet opnieuw afgeleid.
- Afronding gebeurt op één plek in de backend, volgens één vastgelegde regel (afronden per regel of per btw-tarief). Welke regel geldt, wordt vastgesteld bij D-103 en daarna gedekt door tests met randgevallen.
- Prijzen inclusief of exclusief btw invoeren is een instelling van de onderneming. Intern wordt altijd met één vorm gerekend.

Vast te stellen onder D-103, vóór de bouw:

- De wettelijk verplichte gegevens op een factuur.
- De btw-tarieven die van toepassing zijn op de diensten van een personal trainer, en vrijstellingen.
- De kleineondernemersregeling en de gevolgen voor de factuurtekst.
- De bewaarplicht en hoe die zich verhoudt tot verwijderverzoeken; zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).

## 6. Onveranderlijkheid (D-013)

De regel wordt op drie plaatsen afgedwongen:

| Plaats | Maatregel |
|---|---|
| Applicatie | De module biedt na uitgifte geen bewerking meer aan die de inhoud wijzigt. |
| Database | Een trigger weigert `UPDATE` en `DELETE` op `invoices` en `invoice_lines` van een uitgegeven factuur. Alleen de velden voor de betaalstatus mogen wijzigen. |
| Document | De PDF wordt eenmaal gegenereerd en opgeslagen met controlesom. Opnieuw genereren is alleen toegestaan als de controlesom gelijk blijft. |

Een fout op een uitgegeven factuur wordt hersteld met een creditnota en zo nodig een nieuwe factuur.

## 7. Creditnota's

- Een creditnota verwijst altijd naar precies één oorspronkelijke factuur (`credit_notes.invoice_id`, verplicht).
- Een creditnota kan een factuur geheel of gedeeltelijk tegenboeken. De som van alle creditnota's op een factuur mag het factuurbedrag niet overschrijden; dat wordt in de backend en met een constraint gecontroleerd.
- Een creditnota heeft een eigen nummer uit een eigen reeks, is na uitgifte net zo onveranderlijk als een factuur en krijgt een eigen PDF.
- Een creditnota op een al betaalde factuur levert een tegoed op. Hoe dat wordt verwerkt (terugbetalen of verrekenen), wordt vastgesteld bij de bouw.

## 8. Betalingen

- Een betaling is een registratie dat er geld is ontvangen (`payments`). Ze staat los van een factuur.
- `payment_allocations` koppelt een betaling aan een of meer facturen. Eén betaling kan meerdere facturen dekken; een factuur kan in delen worden betaald.
- De betaalstatus van een factuur wordt afgeleid uit de toewijzingen en creditnota's.
- In de MVP registreert de trainer betalingen handmatig (bijvoorbeeld een bankoverschrijving). Een betaalprovider is een open beslissing (D-102) en komt achter een adapter.
- Elke betaling van buiten heeft een unieke verwijzing van de provider. `UNIQUE (tenant_id, provider, provider_reference)` zorgt dat een dubbele melding niet tweemaal wordt verwerkt. De verwerking beantwoordt een herhaalde melding als geslaagd, zonder een tweede boeking.
- Meldingen van een provider (webhooks) worden op echtheid gecontroleerd, opgeslagen en daarna in een worker verwerkt. De ontvangst en de verwerking zijn gescheiden, zodat een fout in de verwerking geen melding kwijtmaakt.

## 9. Idempotency

- Elk wijzigend verzoek aan de financiële endpoints vereist een `Idempotency-Key`.
- De sleutel wordt met een hash van het verzoek opgeslagen in `idempotency_keys`. Een herhaald verzoek met dezelfde sleutel en dezelfde inhoud krijgt het oorspronkelijke antwoord terug. Dezelfde sleutel met andere inhoud wordt geweigerd.
- Dit geldt in ieder geval voor: uitgeven, crediteren, betaling registreren, betaling toewijzen, synchronisatie starten.

## 10. Externe boekhouding

- Een koppeling is optioneel en per onderneming in te schakelen (`accounting_integrations`).
- Elke koppeling is een adapter achter één interface (ontwikkelregel 8). De financiële module kent Moneybird niet; ze kent alleen de interface.
- Richting: van LivCoach naar de boekhouding. LivCoach blijft de bron. Wijzigingen in het externe pakket worden niet teruggeschreven naar een uitgegeven factuur.
- `external_invoice_mappings` bewaart per factuur de externe verwijzing en de synchronisatiestatus. Daarmee is een synchronisatie herhaalbaar zonder dubbele facturen aan de andere kant.
- Synchronisatie loopt via de outbox en een worker, met herhaalpogingen en oplopende wachttijd. Na een vast aantal mislukte pogingen komt de factuur in een lijst die de trainer ziet en handmatig opnieuw kan aanbieden.
- Toegangstokens van de koppeling staan versleuteld in de geheimenopslag, niet in de tabel.
- De koppeling met Moneybird hoort bij P9 en valt buiten de kern-MVP (D-017). Welke gegevens Moneybird vereist en hoe contacten worden gekoppeld, wordt in P9 uitgezocht aan de hand van de actuele API-documentatie.

## 11. Rechten en vastlegging

- Aparte rechten voor inzien, concept bewerken, uitgeven, crediteren en betalingen registreren; zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §7.3.
- Een klant ziet alleen zijn eigen uitgegeven facturen en creditnota's, nooit concepten.
- Platformbeheerders hebben geen toegang tot facturen van ondernemingen (D-016).
- Uitgeven, crediteren, betalingen en wijzigingen van financiële instellingen komen in `audit_logs`.

## 12. Verplichte tests

Uit de roadmap, onderdeel facturatie:

| Eis | Test |
|---|---|
| Factuurnummers zijn uniek | Veel gelijktijdige uitgiften binnen één onderneming leveren een aaneengesloten reeks zonder dubbelen en zonder gaten. |
| Uitgegeven facturen zijn onveranderlijk | Een wijziging via de API wordt geweigerd; een rechtstreekse `UPDATE` in de database wordt door de trigger geweigerd. |
| Dubbele betaalmeldingen veroorzaken geen dubbele verwerking | Dezelfde melding tweemaal aanbieden levert één betaling en één toewijzing. |
| Creditnota's zijn correct gekoppeld | Een creditnota zonder factuur kan niet bestaan; de som van creditnota's kan het factuurbedrag niet overschrijden. |

Aanvullend:

- Totalen kloppen bij gemengde btw-tarieven en bij bedragen die afronding vereisen.
- Een mislukte uitgifte laat geen gat in de nummering achter.
- Een wijziging van klantadres of bedrijfsgegevens verandert geen uitgegeven factuur.
- Facturen van onderneming A zijn niet zichtbaar voor onderneming B.
- Een storing van de externe koppeling verhindert uitgifte niet.

## 13. Open punten

- Betaalprovider (D-102).
- Nederlandse btw- en factuureisen, inclusief afrondingsregel (D-103).
- Terugkerende facturen op basis van pakketten (D-117): automatisch per periode of handmatig. Niet bouwen zonder besluit (D-125).
- Betalingsherinneringen: vorm en automatisering.
- Verwerking van een tegoed na creditering van een betaalde factuur.
- Facturatie van het platform aan ondernemingen (D-108).
