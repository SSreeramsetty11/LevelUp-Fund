// HCB adds a signed donation token to the redirect link. This page does not use
// it, so drop it before anything else loads and keep it out of browser history.
if (location.search) history.replaceState(null, "", location.pathname + location.hash);
