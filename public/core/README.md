# Embedded emulator runtime

These files are the prebuilt Pilas-melonDS WebAssembly runtime. They are served
statically by Vite and loaded by the module worker. See
`../../THIRD_PARTY_NOTICES.md` for provenance and licenses.

Do not place ROMs, BIOS dumps, firmware, NAND images or save data in this folder.
The emulator uses your browser's IndexedDB for user-provided files.
