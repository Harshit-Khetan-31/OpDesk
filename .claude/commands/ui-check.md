---
description: Check a page against the design system in the browser and with design-critic
argument-hint: <route, e.g. /app/queue>
---
Route: $ARGUMENTS

1. Make sure the backend (4000) and frontend (3000) are running; start them if not.
2. Open `http://localhost:3000$ARGUMENTS` at 1440×900 and 390×844, in light and dark mode. Take screenshots if a browser tool is available.
3. Force each state: loading (slow network or a skeleton story), empty (a filter with no results), and error (stop the backend).
4. Use keyboard only: Tab through the page and check the focus ring and order.
5. Ask the `design-critic` agent to review the page's source files.
6. Report the problems as `screen/state | problem | fix`, then fix them if the user agrees.
