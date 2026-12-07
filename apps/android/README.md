# LivCoach Android-app

Native klantenapp voor Android in Kotlin (D-080). De scaffold volgt in fase P6.

- Gedeelde app voor alle ondernemingen; huisstijl per onderneming wordt na het kiezen van de onderneming geladen.
- Geen businesslogica in de app. Alle regels liggen in de API.
- De API-client wordt gegenereerd uit de OpenAPI-specificatie van `apps/api`.
- Design tokens worden gegenereerd uit `packages/design-system`.

Ontwerp: [docs/MOBILE_APP.md](../../docs/MOBILE_APP.md). Open punten voor P6 (UI-framework, minimale Android-versie, generator, CI voor native builds) staan daar.

Deze map is geen pnpm-workspacepakket.
