# Native shortcut service

`createShortcutService({ shell, app, nativeImage })` uses Electron's main-process
objects. No Electron import occurs in this module, so validation and filesystem
behavior are also testable with Node. Every method is asynchronous.

| Method | Result |
| --- | --- |
| `scan()` | `{ entries, warnings }` from current-user/public Desktop and Start Menu |
| `pickEntries(paths)` | Valid entries for selected absolute local paths or HTTP(S) URLs |
| `launch(entry, { admin: false })` | `{ opened: true }`; throws a readable error on failure |
| `reveal(entry)` | `{ revealed: true }`; selects the resolved local target when possible |
| `inspect(entries)` | `{ results: [{ id, status, reason, ...metadata }], checkedAt }` |
| `repair(entries)` | `{ repairs: [{ id, target, ...metadata }], unresolved }` |
| `icons(entries)` | `[{ id, icon?, resolvedTarget?, iconLocation? }]`; refreshes native icons and ignores supplied cached images |

Entries contain `id`, `name`, `kind`, `target`, `needsRelink`, and optional `icon`
(native image data URL). Preserve `resolvedTarget`, `arguments`, `shortcutName`,
`identity`, `workingDirectory`, and `iconLocation` when saving entries. These let repair compare
the former application identity after the original shortcut disappears. Repairs
never include `name`, so applying them preserves user-defined names and IDs.
Scanned entries also include `source: 'desktop' | 'startmenu'`, based on Windows
known-folder locations rather than directory names (including redirected folders).

Icon extraction first respects an explicit `.lnk` icon resource and its signed
resource index, using Windows `SHDefExtractIcon` to request a 256 px image in the
JSON-only PowerShell bridge. Executables and ICO files without an explicit icon
location use the same high-resolution extraction. Detailed PNGs are reduced to
192 px only when needed to fit the existing persisted icon size limit. Requests
are cached and batched in groups of 64 to stay below the bridge response limit.
Electron file icons remain a fallback, and the service uses the `.lnk` file
itself only as a last fallback. Both imported entries and later `icons()` calls use
the same resolution order; a nonempty generic shortcut icon cannot mask the real
program icon. Resource PNGs remain in memory and no icon files are written by the
production service.

The original `.lnk` remains the launch target. Windows therefore applies its
stored arguments and working directory. HTTP(S) `.url` files are parsed into web
addresses. Other protocols, such as Steam game links, remain local `.url` files
and are opened with `shell.openPath`, never `openExternal`. Direct URL entries
allow only HTTP(S) and cannot contain embedded credentials. `unverified` means existence could
not be established (including shell namespace targets, inaccessible files and
web addresses); it is not equivalent to `missing`.

The static PowerShell script is read through Node and passed as an encoded
command. All varying data travels as UTF-8 JSON on stdin, never as executable
PowerShell source. Ordinary launches use Electron `shell.openPath`; admin launch
uses `Start-Process -Verb RunAs` for a single `.exe` or `.lnk`. The app itself is
not elevated. Opening files and admin launch are only performed by explicit
`launch` calls, never by scanning, inspecting or repairing.

Scan is limited to 5,000 shortcuts, 2,500 directories and six directory levels.
Repair also checks App Paths registry entries and up to 1,500 bounded program
directories (two levels below Program Files or per-user Programs). It never
searches the whole disk. Automatic rebinding needs a unique exact executable
path plus arguments, or the same shortcut name, executable basename and
arguments. Missing or ambiguous identity is left for manual relinking.

The service independently validates renderer inputs. Exported helpers are
`validateTarget`, `validateEntry`, `validateEntries`, `identityKey`,
`chooseRepairCandidate`, and `runPowerShell`. Invalid or unsupported input throws;
IPC handlers should surface only the error message to the renderer.
