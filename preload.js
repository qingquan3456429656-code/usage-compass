const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('compass', {
  snapshot: () => ipcRenderer.invoke('compass:snapshot'),
  state: () => ipcRenderer.invoke('compass:state'),
  gpu: () => ipcRenderer.invoke('compass:gpu'),
  setZoom: (z) => ipcRenderer.invoke('compass:set-zoom', z),
  setPinned: (pinned) => ipcRenderer.invoke('compass:set-pinned', !!pinned),
  setCompact: (compact) => ipcRenderer.invoke('compass:set-compact', !!compact),
  setHeight: (height) => ipcRenderer.send('compass:set-height', height),
  setCompactHeight: (height) => ipcRenderer.invoke('compass:compact-height', height),
  setCompactWidth: (width) => ipcRenderer.invoke('compass:compact-width', width),
  setWidth: (width) => ipcRenderer.send('compass:set-width', width),
  setMode: (mode) => ipcRenderer.invoke('compass:set-mode', mode),
  exportReport: (name, content) => ipcRenderer.invoke('compass:export', { name, content }),
  manualGet: () => ipcRenderer.invoke('compass:manual-get'),
  manualSave: (payload) => ipcRenderer.invoke('compass:manual-save', payload),
  manualRemove: (tool) => ipcRenderer.invoke('compass:manual-remove', tool),
  mediaList: (kind) => ipcRenderer.invoke('compass:media-list', kind),
  mediaPick: (kind) => ipcRenderer.invoke('compass:media-pick', kind),
  mediaOpen: (kind) => ipcRenderer.invoke('compass:media-open', kind),
  mediaBuffer: (kind, name) => ipcRenderer.invoke('compass:media-buffer', kind, name),
  refresh: () => ipcRenderer.invoke('compass:refresh'),
  openData: () => ipcRenderer.invoke('compass:open-data'),
  quit: () => ipcRenderer.invoke('compass:quit'),
  onToggleCompact: (fn) => {
    const handler = () => fn()
    ipcRenderer.on('compass:toggle-compact', handler)
    return () => ipcRenderer.removeListener('compass:toggle-compact', handler)
  },
  onPinChanged: (fn) => {
    const handler = (_event, pinned) => fn(!!pinned)
    ipcRenderer.on('compass:pin-changed', handler)
    return () => ipcRenderer.removeListener('compass:pin-changed', handler)
  },
  onSnapshot: (fn) => {
    const handler = (_event, payload) => fn(payload)
    ipcRenderer.on('compass:snapshot', handler)
    return () => ipcRenderer.removeListener('compass:snapshot', handler)
  },
})
