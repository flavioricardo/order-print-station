// Browsers slow down the timers of a page in the background, not of its workers.
setInterval(() => postMessage('tick'), 10_000);
