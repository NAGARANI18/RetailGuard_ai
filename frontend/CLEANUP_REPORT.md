# RetailGuard AI Frontend Cleanup

Cleaned from the uploaded `frontend.zip`.

## Changes
- Removed unused React imports from component pages.
- Removed unused `dataHelpers` imports/destructuring from page components.
- Reduced every page's `ctx` destructuring to only the values it actually uses.
- Removed unused UI component imports from pages.
- Removed unused starter Vite assets: `react.svg`, `vite.svg`, `hero.png`.
- Removed unused helper imports from `App.jsx`.
- Removed unused variables in `App.jsx`.
- Simplified loading-progress effect initialization.
- Fixed `DonutChart` so it does not mutate a render-local variable.
- Made `donutColor` private to `UI.jsx` so Fast Refresh has component-only exports.
- Removed two exact duplicate CSS rules.

## Verification
- `npm run lint`: passes with 0 errors and 0 warnings.
- `npm run build`: could not be completed in the analysis environment because the uploaded `node_modules` contains a Windows-specific Rolldown native binding while the verification environment is Linux. The source itself passes ESLint.

## Install/run locally
From the frontend directory:

```bash
npm install
npm run lint
npm run build
npm run dev
```
