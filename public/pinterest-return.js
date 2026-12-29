// Remove the short-lived Pinterest authorization code from browser history.
history.replaceState(null, '', location.pathname)
