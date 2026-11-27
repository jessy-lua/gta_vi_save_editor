// SPDX-License-Identifier: Apache-2.0
// Maps the victory image at its preferred base, patches in the tables captured
// from the live game, and calls the game's own codec functions. No reimplementation.
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>

#define IMAGE_BASE ((UINT_PTR)0x140000000ULL)
#define RVA_UNPACK 0x560A710ULL
#define RVA_FLUSH  0x56094A0ULL
#define RVA_NIBBLE 0x5604AD0ULL
#define RVA_DRIVER 0x560A930ULL
#define RVA_FINAL  0x560CC30ULL
#define RVA_RBF    0x16B31C0ULL

static unsigned char *g_base;

static unsigned char *file_bytes(const char *path, size_t *len) {
  FILE *f = fopen(path, "rb");
  if (!f) { fprintf(stderr, "open failed: %s\n", path); exit(2); }
  fseek(f, 0, SEEK_END);
  long n = ftell(f);
  fseek(f, 0, SEEK_SET);
  unsigned char *b = (unsigned char *)malloc((size_t)n);
  if (fread(b, 1, (size_t)n, f) != (size_t)n) { fprintf(stderr, "read failed: %s\n", path); exit(2); }
  fclose(f);
  *len = (size_t)n;
  return b;
}

static void patch_table(const char *path, size_t rva, size_t size) {
  size_t n;
  unsigned char *b = file_bytes(path, &n);
  if (n < size) { fprintf(stderr, "table too short: %s (%zu)\n", path, n); exit(2); }
  memcpy(g_base + rva, b, size);
  free(b);
}

static void dump(const char *label, unsigned char *p, size_t n) {
  printf("%s:", label);
  for (size_t i = 0; i < n; i++) {
    if (i % 16 == 0) printf("\n  %04zx:", i);
    printf(" %02x", p[i]);
  }
  printf("\n");
}

typedef void (__fastcall *unpack_fn)(void *, unsigned __int64, void *);
typedef void (__fastcall *flush_fn)(void *, void *);
typedef unsigned int (__fastcall *nibble_fn)(void *, unsigned int *);

int main(int argc, char **argv) {
  const char *payload_path = argc > 1 ? argv[1]
    : "D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/-00000000-0000-0000-0000-00007952987a/SARC0015~f3ad35e1a05a7da0/v3/0";
  const char *tables = "work/";

  size_t dll_len;
  unsigned char *dll = file_bytes(
    "D:/Games/game_scarlett/_cache/images/victory-image-b99f876b74d4a77f.dll", &dll_len);
  IMAGE_DOS_HEADER *dos = (IMAGE_DOS_HEADER *)dll;
  IMAGE_NT_HEADERS64 *nt = (IMAGE_NT_HEADERS64 *)(dll + dos->e_lfanew);
  g_base = (unsigned char *)VirtualAlloc((LPVOID)IMAGE_BASE, nt->OptionalHeader.SizeOfImage,
    MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
  if (!g_base) { fprintf(stderr, "cannot map image at preferred base\n"); return 3; }
  printf("mapped at %p (wanted %p)\n", (void *)g_base, (void *)IMAGE_BASE);
  memcpy(g_base, dll, nt->OptionalHeader.SizeOfHeaders);
  IMAGE_SECTION_HEADER *sec = IMAGE_FIRST_SECTION(nt);
  for (int i = 0; i < nt->FileHeader.NumberOfSections; i++, sec++) {
    if (sec->SizeOfRawData) memcpy(g_base + sec->VirtualAddress, dll + sec->PointerToRawData, sec->SizeOfRawData);
  }

  // Runtime-filled tables, captured from the running game. Sizes are the symbol
  // sizes from IDA; the dumps are larger because the debugger dumped whole pages.
  char path[512];
  snprintf(path, sizeof(path), "%slive-bt.bin", tables);    patch_table(path, 0x67E2080, 0x20000);
  snprintf(path, sizeof(path), "%slive-wt.bin", tables);    patch_table(path, 0x5FB4E80, 0x7000);
  snprintf(path, sizeof(path), "%slive-rot.bin", tables);   patch_table(path, 0x5F443D0, 0x450);
  snprintf(path, sizeof(path), "%slive-tab.bin", tables);   patch_table(path, 0x5FBB980, 0x600);
  snprintf(path, sizeof(path), "%slive-wt16.bin", tables);  patch_table(path, 0x6E09530, 0x90000);
  puts("tables patched");

  size_t payload_len;
  unsigned char *payload = file_bytes(payload_path, &payload_len);
  printf("payload %zu bytes\n", payload_len);

  void *st = calloc(1, 2048);
  unpack_fn unpack = (unpack_fn)(g_base + RVA_UNPACK);
  unpack(payload, payload_len, st);

  unsigned char *s = (unsigned char *)st;
  printf("counter %llu rowidx %llu\n",
    (unsigned long long)*(unsigned __int64 *)s,
    (unsigned long long)*(unsigned __int64 *)(s + 0x110));
  dump("rows", s + 8, 64);
  dump("nodes before flush", s + 280, 144);

  flush_fn flush = (flush_fn)(g_base + RVA_FLUSH);
  flush(s + 280, s + 8);
  dump("nodes after flush", s + 280, 144);

  nibble_fn nibble = (nibble_fn)(g_base + RVA_NIBBLE);
  unsigned int word;
  for (int i = 0; i < 8; i++) {
    nibble(s + 280 + 18 * i, &word);
    printf("word[%d] = %08x (%u)\n", i, word, word);
  }

  // Now run the game's own top-level driver on the whole payload.
  void *st2 = calloc(1, 8192);
  // The game seeds the writer byte counter with 64; that is why the live
  // counter is 64 ahead of the file offset of the input chunk.
  *(unsigned __int64 *)st2 = 16;
  unpack_fn driver = (unpack_fn)(g_base + RVA_DRIVER);
  driver(payload, payload_len, st2);
  unsigned char *d = (unsigned char *)st2;
  printf("driver counter %llu rowidx %llu\n",
    (unsigned long long)*(unsigned __int64 *)d,
    (unsigned long long)*(unsigned __int64 *)(d + 0x110));
  dump("driver rows", d + 8, 64);
  dump("driver nodes", d + 280, 144);
  // Look for printable JSON-like text anywhere in the struct.
  for (size_t i = 0; i + 16 < 8192; i++) {
    if (d[i] == '{' && d[i + 1] == '"') {
      printf("json-like at struct+%zu: %.64s\n", i, (char *)d + i);
      break;
    }
  }
  // Known hashes from the decoded reference file (little-endian dwords).
  unsigned int known[] = { 0x7a47cb05, 0x029bbf82, 0x2d2c7d8c, 0x2e4a1cda, 0x6ac593ca };
  for (size_t i = 0; i + 4 < 8192; i += 4) {
    unsigned int v;
    memcpy(&v, d + i, 4);
    for (size_t k = 0; k < sizeof(known) / sizeof(known[0]); k++) {
      if (v == known[k]) printf("known hash %08x at struct+%zu\n", v, i);
    }
  }
  void (__fastcall *final)(void *) = (void (__fastcall *)(void *))(g_base + RVA_FINAL);
  final(d);
  dump("final nodes", d + 280, 144);

  // Replay the game's own functions chunk by chunk and inspect the decoded
  // 32-bit words that sub_145604AD0 recovers from each flushed node buffer.
  unsigned char rows_group[264];
  unsigned char nodes[144];
  unsigned int word2;
  unsigned int *all_words = (unsigned int *)malloc(40000 * sizeof(unsigned int));
  long long total_words = 0, hit_money = -1, hit_storage = -1;
  for (size_t off = 0, chunk = 0; off < payload_len; off += 16, chunk++) {
    size_t n = payload_len - off < 16 ? payload_len - off : 16;
    void *cst = calloc(1, 2048);
    unpack(payload + off, n, cst);
    memcpy(rows_group + (chunk % 4) * 66, (unsigned char *)cst + 8, 66);
    free(cst);
    if (chunk % 4 != 3) continue;
    memset(nodes, 0, sizeof(nodes));
    flush(nodes, rows_group);
    for (int j = 0; j < 8; j++) {
      nibble(nodes + 18 * j, &word2);
      if (word2 == 19958 && hit_money < 0) hit_money = total_words;
      if (word2 == 2726 && hit_storage < 0) hit_storage = total_words;
      if ((word2 & 0xffff) == 19958 || (word2 >> 16) == 19958) printf("money16 at %lld: %08x\n", total_words, word2);
      if ((word2 & 0xffff) == 2726 || (word2 >> 16) == 2726) printf("storage16 at %lld: %08x\n", total_words, word2);
      if (total_words < 32) printf("word[%lld] = %08x (%u)\n", total_words, word2, word2);
      all_words[total_words] = word2;
      total_words++;
    }
  }
  printf("recovered %lld words; money=%lld storage=%lld\n", total_words, hit_money, hit_storage);
  for (long long i = 8935; i < 8945; i++) printf("near money %lld: %08x\n", i, all_words[i]);
  for (long long i = 12071; i < 12081; i++) printf("near storage %lld: %08x\n", i, all_words[i]);
  FILE *wf = fopen("work/decoded-words.txt", "wb");
  for (long long i = 0; i < total_words; i++) fprintf(wf, "%08x\n", all_words[i]);
  fclose(wf);

  // Call the rbf reader object directly with our own allocations, avoiding the
  // image's allocator (which is not initialised in a manually mapped image).
  void (__fastcall *rbf_init)(void *, void *, void *) =
    (void (__fastcall *)(void *, void *, void *))(g_base + RVA_RBF);
  void *rbf = calloc(1, 256);
  unsigned char *cfg = calloc(1, 32);
  cfg[18] = 0x20;
  rbf_init(rbf, payload, cfg);
  dump("rbf object", (unsigned char *)rbf, 184);
  typedef void (__fastcall *rbf_read)(void *, void *, unsigned int, unsigned int);
  rbf_read read = (rbf_read)(g_base + 0x20AC8B0ULL);
  unsigned char *out = calloc(1, 256);
  read(rbf, out, 64, 1);
  dump("rbf read", out, 64);
  printf("rbf read text: %.64s\n", (char *)out);
  return 0;
}
