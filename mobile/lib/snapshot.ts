import * as FS from 'expo-file-system/legacy'

// Last loaded screen data, saved on the phone so a screen can show it instantly on the next open
// and refresh from the server in the background. Files (not AsyncStorage) so size is not limited.
const path = (name: string) => `${FS.documentDirectory}snap_${name.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`

export async function readSnap<T = any>(name: string): Promise<T | null> {
  try {
    const p = path(name)
    const info = await FS.getInfoAsync(p)
    if (!info.exists) return null
    return JSON.parse(await FS.readAsStringAsync(p)) as T
  } catch { return null }
}

export function writeSnap(name: string, data: any) {
  FS.writeAsStringAsync(path(name), JSON.stringify(data)).catch(() => {})
}
