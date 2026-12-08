// The small bridge the app uses on Windows: list printers and print without the dialog.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kaarobarlyDesktop', {
  platform: 'windows',
  printers: () => ipcRenderer.invoke('kb:printers'),
  print: (html, opts) => ipcRenderer.invoke('kb:print', html, opts),
  netPrint: (host, port, base64) => ipcRenderer.invoke('kb:net-print', host, port, base64),
  openCustomerDisplay: () => ipcRenderer.invoke('kb:customer-display'),
});
