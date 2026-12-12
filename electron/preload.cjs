const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  host: () => ipcRenderer.invoke("host"),
  join: (address) => ipcRenderer.invoke("join", address),
});
