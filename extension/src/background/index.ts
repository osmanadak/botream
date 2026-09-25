// Service worker entry point. Element capture and agent communication are implemented in Phase 12.
chrome.runtime.onInstalled.addListener(() => {
  console.info('Task1 Element Capture installed');
});

export {};
