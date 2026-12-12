# Accessibility verification

The interface targets WCAG 2.1 AA. Automated axe checks run against login and every planning screen in light and dark themes on desktop and mobile Chromium. Reports and screenshots are retained as Actions artifacts. Automated checks supplement keyboard and screen-reader review; they are not a certification of full conformance.

## Keyboard

- Tab/Shift+Tab move through controls; the skip link moves to main content.
- Native dialogs trap focus, restore it when closed and support Escape.
- Press ? outside form fields to open the shortcuts guide.
- Alt+Shift+1 through 7 open overview, events, guests, expenses, chat, reminders and reports within the current wedding.
- Expense cells use arrow keys/Home/End; Enter/F2 edits, Enter/Tab saves and Escape cancels. Ctrl/Command+Z undoes a completed cell edit while focus is in the sheet. Input editing keeps native undo behavior.
- Ctrl/Command+Enter sends a chat message.

Routes announce their title and move focus to main content. Validation errors use alert text; busy, connection and typing states use status announcements. Charts include text equivalents. Reduced-motion preferences disable page, row and chart animation. Both themes use visible focus outlines; status text accompanies colors.

## Repeat the audit

Start an isolated Compose stack with the E2E override, install Chromium with `npx playwright install --with-deps chromium`, then run `npm run test:a11y`. These tests create synthetic accounts and weddings only on localhost. Never point browser or load tests at production.

Review real assistive technology behavior, 200% zoom, contrast on populated data, mobile navigation, upload controls and date/time widgets before a public production launch.
