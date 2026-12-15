const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studioflow', {
  query: (sql, params) => ipcRenderer.invoke('db:query', sql, params),
  exec: (sql, params) => ipcRenderer.invoke('db:exec', sql, params),
  insert: (sql, params) => ipcRenderer.invoke('db:insert', sql, params),
  transaction: (statements) => ipcRenderer.invoke('db:transaction', statements),
  upload: (folder, name, dataBase64) => ipcRenderer.invoke('file:upload', { folder, name, dataBase64 }),
  copyText: (text) => ipcRenderer.invoke('clip:copy', text),
  saveText: (suggestedName, text) => ipcRenderer.invoke('file:saveText', { suggestedName, text }),
  meta: () => ipcRenderer.invoke('app:meta'),
});
