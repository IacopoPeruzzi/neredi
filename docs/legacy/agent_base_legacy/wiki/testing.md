# Test automatici

Suite Vitest + Testing Library (jsdom), su entrambi i repo. Stato al 29/09/2026:
didi-lovable-1 ~372 test, didi-lovable-2 ~269 test, più alcuni `it.fails` (vedi sotto).

```bash
npm test                 # tutta la suite, una volta
npm run test:watch       # in sviluppo
npm run test:coverage    # con coverage e soglie: è quello che gira in CI
```

## Cosa c'è

| Livello | Dove | Note |
|---|---|---|
| Logica pura | `src/lib/**/*.test.ts` | citazioni, euristiche PDF (regressioni #6), prompt, utils |
| Hook | `src/hooks/*.test.ts` | contro il Supabase finto |
| Pipeline documenti | `src/lib/pdf/analyzeDocuments.test.ts`, `aiCall.test.ts` | pdf.js/canvas simulati, euristiche vere |
| Componenti (solo -1) | `src/components/**/*.test.tsx`, `src/App.test.tsx` | interazioni utente reali, niente snapshot |
| Solo -2 | `useChat.arena.test.ts`, `useUI.darkMode.test.ts`, `src/lib/arena/` | arena e dark mode esistono solo lì |

Non ancora fatti: **E2E nel browser** (didi-lovable-1#41) ed **edge function Deno**
(didi-lovable-1#42).

## Regole della suite

- **Mai il backend vero.** `src/test/setup.ts` sostituisce `@/integrations/supabase/external`
  in TUTTI i test col fake di `src/test/fakeSupabase.ts`, e fa fallire ogni `fetch` non
  previsto. Le edge function si simulano con `mockFetch({ "nome-function": handler })`.
  Nessun test chiama il gateway LLM di Lovable: consuma i crediti della produzione.
- **Mai dati reali.** I PDF di test si generano con `src/test/pdfFixtures.ts` (pdf-lib);
  le risposte del modello sono in `src/test/llmFixtures.ts`.
- **Il fake impone le regole del progetto**: `select()` senza colonne o con `*` (anche
  annidato) fa fallire il test. `single()` senza righe dà PGRST116, come PostgREST.
- **`it.fails` = bug noto, non ancora corretto.** Il test descrive il comportamento giusto e
  oggi fallisce; quando il bug viene corretto diventa rosso e va trasformato in `it`. Ogni
  `it.fails` ha una issue (#34-#40, didi-lovable-2#6). Correggendo il bug, trasformare il
  test fa parte del fix.
- **Prima di fidarsi di un test nuovo, romperlo**: cambiare la riga di codice che dovrebbe
  proteggere e verificare che diventi rosso (mutation check a mano). È così che sono stati
  trovati i test che "passavano senza verificare nulla".

## Trappole note

- `vitest` senza `globals`: il `cleanup()` di Testing Library è chiamato a mano in
  `setup.ts`. Senza, gli hook dei test precedenti restano montati coi timer attivi.
- jsdom non ha `scrollIntoView`, `ResizeObserver`, gli object URL: stub in `setup.ts`.
- Dentro `react-resizable-panels` (DocumentValidation) `user.type` non funziona in jsdom:
  ogni rettangolo è 0×0 e il click viene preso per un trascinamento. Usare focus + tastiera
  (`retype` nel test).
- `user-event` installa i suoi appunti finti: leggere con `navigator.clipboard.readText()`.
- `Response` di Node non riconosce il `Blob` di jsdom: nei mock usare body stringa.
- Fuso orario fissato a UTC in `setup.ts` (`toLocaleDateString` dipende dalla macchina).
- I due repo condividono i file di test del codice condiviso: vanno tenuti **identici**
  (copiare, verificare con `diff -q`). Divergono solo i test di arena, dark mode, prompt
  medico e componenti.

## Coverage e CI

La CI (`.github/workflows/ci.yml`) ha due job paralleli, `typecheck-and-build` e
`unit-test`. Il secondo esegue `npm run test:coverage`: se la coverage scende sotto
`test.coverage.thresholds` in `vite.config.ts`, il job fallisce. Le soglie sono **minimi
fissi** con ~2 punti di margine sul misurato: **non salgono da sole**. Quando una PR alza la
coverage, alzarle a mano nella stessa PR (misurato meno ~2); non abbassarle mai. Sono diverse
fra i due repo (-2 non ha i test dei componenti). Il report HTML è negli artifact del run.

⚠️ **`main` non è protetto**: l'organizzazione è sul piano Free e GitHub non offre branch
protection né rulesets sui repo privati. Una PR con la CI rossa resta mergiabile: **non
mergiare a rosso**, è una regola di disciplina, non un blocco tecnico.
