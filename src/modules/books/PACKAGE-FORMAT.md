# Book package format (বইঘর)

Version 1. One package holds one file: the PDF, or the approved text. The app reads the same format;
the backend module `books.crypto.ts` writes it.

## Bytes

```
"BGPK"            4 bytes  magic
version           1 byte   = 1
header length     4 bytes  big-endian uint32
header JSON       n bytes  UTF-8
frame 0           4-byte big-endian length, then that many bytes
frame 1           ...
...
manifest JSON     n bytes  UTF-8
manifest length   4 bytes  big-endian uint32
"BGPM"            4 bytes  trailer magic
```

A frame is `nonce (12 bytes) | AES-256-GCM ciphertext | tag (16 bytes)`. The ciphertext length is at
most `chunkSize + 16`.

## Header (public, no secret)

```json
{ "v": 1, "fileId": "...", "fileVersion": 1, "kind": "PDF", "chunkSize": 1048576, "createdAt": "2026-12-25T00:00:00.000Z" }
```

## Manifest (trailer, no secret)

```json
{ "format": 1, "fileId": "...", "fileVersion": 1, "kind": "PDF", "chunkSize": 1048576,
  "chunkCount": 12, "plainSize": 12345678, "plainSha256": "hex" }
```

## Encryption

- AES-256-GCM, one fresh random 96-bit nonce per chunk, 128-bit tag.
- Additional authenticated data for chunk `i` of `n`:

  ```
  fileId + ":" + fileVersion + ":" + kind + ":" + i + ":" + n
  ```

  A chunk moved to another position, copied from another file or version, or a package whose last
  chunks were cut off fails the tag check. The reader also checks `chunkCount`, `plainSize` and
  `plainSha256` before showing anything.
- The 32-byte content key per file is random and stored only wrapped: `v1.<iv>.<tag>.<ciphertext>`
  (base64url), encrypted with `BOOKS_MASTER_KEY` under AES-256-GCM.
- Chunk size 1 MiB = 1048576. The chunk count is `ceil(plainSize / chunkSize)`, at least 1, and is
  fixed before the first frame so a stream can be written once.

## Range reads

The app fetches `GET /api/mobile/books/:id/package/:part` with `Range`. Frame `i` starts at
`frameOffset + i * (4 + 12 + chunkSize + 16)` when every frame is full; the last frame is shorter.
The app computes the exact offset from `chunkCount`/`plainSize`, or requests the part that holds the
page it needs and reads the frame length prefix.

## Test vectors

`src/modules/books/books.crypto.test.ts` holds fixed vectors: a known content key, a fixed nonce
sequence and the resulting bytes. The app test (`app-user/test/books_package_test.dart`) decodes the
same vectors, so a change on one side breaks both.
