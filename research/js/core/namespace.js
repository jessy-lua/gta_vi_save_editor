// SPDX-License-Identifier: Apache-2.0
// Shared namespace. The app is deliberately build-free: every module is a classic
// script so that index.html can be opened straight from disk (file://) and later
// wrapped by Electron without a bundler.
window.GTA = window.GTA || {};
window.GTA.version = '0.1.0';
