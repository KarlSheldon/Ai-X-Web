#include "ukernel.h"
#include "wpa2.h"

/* Ai-X-Web WebAssembly (wasm32) Freestanding Microkernel HAL
 *  - Zero CRT / zero Emscripten dependencies (clang --target=wasm32 + wasm-ld)
 *  - Real clean-room MC68060 CPU / 80-bit FPU / MMU / PV_HMEM in Wasm linear memory
 *  - Zero-copy RGBA8888 framebuffer for HTML5 Canvas ImageData
 *  - JS-backed virtual block device (web0 -> amigasys_web.img), UART, RTC & HID
 */

/* ==================== JS Host Imports ==================== */
__attribute__((import_module("env"), import_name("js_serial_putc")))
extern void js_serial_putc(uint32_t ch);

__attribute__((import_module("env"), import_name("js_now_ms")))
extern double js_now_ms(void);

__attribute__((import_module("env"), import_name("js_epoch_sec")))
extern uint32_t js_epoch_sec(void);

__attribute__((import_module("env"), import_name("js_blk_read")))
extern int32_t js_blk_read(uint32_t lba, uint32_t count, uint32_t dst_ptr);

__attribute__((import_module("env"), import_name("js_blk_write")))
extern int32_t js_blk_write(uint32_t lba, uint32_t count, uint32_t src_ptr);

/* memcpy, memmove, memset are provided by host_ukernel/arch/x86_64/libk.c */

extern uint8_t __heap_base;

/* ==================== Static Buffers & State ==================== */
#define ROM_BUF_BYTES (512U * 1024U)
#define EXT_BUF_BYTES (1536U * 1024U)
#define HMEM_CHUNK_SZ (2ULL * 1024ULL * 1024ULL)
#define HMEM_CHUNKS   16U /* 32 MiB PV_HMEM pool */

static uint8_t g_rom_buf[ROM_BUF_BYTES] __attribute__((aligned(4096)));
static uint8_t g_ext_buf[EXT_BUF_BYTES] __attribute__((aligned(4096)));
static uint8_t g_heap_buf[4U * 1024U * 1024U] __attribute__((aligned(16)));
static size_t  g_heap_off = 0;

static uint64_t g_pmm_base = 0;
static uint64_t g_pmm_cur  = 0;
static uint64_t g_pmm_end  = 0;
static uint64_t g_hmem_base = 0;
static uint32_t g_hmem_total = 0;
static uint32_t g_hmem_free = 0;
static uint8_t  g_hmem_used[HMEM_CHUNKS];

static double   g_boot_ms = 0.0;
static uint32_t g_timer_hz = 100U;
static BootInfo g_wasm_bi;
uk_acpi_info_t  g_acpi;

/* Serial RX ring buffer */
static uint8_t  g_rx_buf[1024];
static uint32_t g_rx_head = 0, g_rx_tail = 0;

/* HID queue */
static uk_hid_event_t g_hid_q[256];
static uint32_t g_hid_head = 0, g_hid_tail = 0;

/* Block device */
static uk_blk_dev_t g_web_blk;
static uint32_t g_blk_reads = 0;
static uint32_t g_blk_writes = 0;
static uint32_t g_stats[10];

/* ==================== Memory Manager (PMM / Heap / PV_HMEM) ==================== */
void pmm_init(const BootInfo *bi) {
    (void)bi;
    uint64_t start = ((uint64_t)(uintptr_t)&__heap_base + 4095ULL) & ~4095ULL;
    uint64_t total = (uint64_t)__builtin_wasm_memory_size(0) * 65536ULL;
    g_pmm_base = start;
    g_pmm_cur  = start;
    g_pmm_end  = (total > start) ? total : start;
}

uint64_t pmm_alloc_pages(size_t count) {
    if (count == 0) count = 1;
    uint64_t need = (uint64_t)count * 4096ULL;
    if (g_pmm_cur + need > g_pmm_end) return 0;
    uint64_t res = g_pmm_cur;
    g_pmm_cur += need;
    kmemset((void *)(uintptr_t)res, 0, (size_t)need);
    return res;
}

void pmm_free_pages(uint64_t phys, size_t count) { (void)phys; (void)count; }
uint64_t pmm_total_bytes(void) { return (g_pmm_end > g_pmm_base) ? (g_pmm_end - g_pmm_base) : 0; }
uint64_t pmm_free_bytes(void)  { return (g_pmm_end > g_pmm_cur)  ? (g_pmm_end - g_pmm_cur)  : 0; }
uint64_t mm_total_ram_bytes(void) { return (uint64_t)__builtin_wasm_memory_size(0) * 65536ULL; }

void hmem_init(const BootInfo *bi) {
    (void)bi;
    kmemset(g_hmem_used, 0, sizeof(g_hmem_used));
    g_hmem_base = 0; g_hmem_total = 0; g_hmem_free = 0;
    uint64_t aligned = (g_pmm_cur + HMEM_CHUNK_SZ - 1ULL) & ~(HMEM_CHUNK_SZ - 1ULL);
    uint64_t need = (uint64_t)HMEM_CHUNKS * HMEM_CHUNK_SZ;
    if (aligned + need + (80ULL << 20) > g_pmm_end) return;
    g_hmem_base = aligned;
    g_pmm_cur = aligned + need;
    g_hmem_total = HMEM_CHUNKS;
    g_hmem_free = HMEM_CHUNKS;
}

uint64_t hmem_alloc_chunk(void) {
    for (uint32_t i = 0; i < g_hmem_total; i++) {
        if (!g_hmem_used[i]) {
            g_hmem_used[i] = 1U;
            g_hmem_free--;
            uint64_t pa = g_hmem_base + (uint64_t)i * HMEM_CHUNK_SZ;
            kmemset((void *)(uintptr_t)pa, 0, (size_t)HMEM_CHUNK_SZ);
            return pa;
        }
    }
    return 0;
}

void hmem_free_chunk(uint64_t phys) {
    if (!g_hmem_base || phys < g_hmem_base) return;
    uint32_t idx = (uint32_t)((phys - g_hmem_base) / HMEM_CHUNK_SZ);
    if (idx < g_hmem_total && g_hmem_used[idx]) {
        g_hmem_used[idx] = 0U;
        g_hmem_free++;
    }
}

uint64_t hmem_total_bytes(void) { return (uint64_t)g_hmem_total * HMEM_CHUNK_SZ; }
uint64_t hmem_free_bytes(void)  { return (uint64_t)g_hmem_free * HMEM_CHUNK_SZ; }

void vmm_init(const BootInfo *bi) { (void)bi; }
void vmm_map_page(uint64_t v, uint64_t p, uint64_t f) { (void)v;(void)p;(void)f; }
void vmm_map_mmio(uint64_t p, uint64_t s) { (void)p;(void)s; }
bool vmm_has_pat_wc(void) { return false; }
bool vmm_map_wc(uint64_t p, uint64_t s) { (void)p;(void)s; return false; }

void heap_init(void) { g_heap_off = 0; }
void *kmalloc(size_t size) {
    size = (size + 15U) & ~15U;
    if (g_heap_off + size <= sizeof(g_heap_buf)) {
        void *p = &g_heap_buf[g_heap_off];
        g_heap_off += size;
        return p;
    }
    uint64_t pa = pmm_alloc_pages((size + 4095U) / 4096U);
    return pa ? (void *)(uintptr_t)pa : NULL;
}
void *kzalloc(size_t size) {
    void *p = kmalloc(size);
    if (p) kmemset(p, 0, size);
    return p;
}
void kfree(void *ptr) { (void)ptr; }
void *dma_alloc_coherent(size_t size, uint64_t *out_phys) {
    uint64_t pa = pmm_alloc_pages((size + 4095U) / 4096U);
    if (out_phys) *out_phys = pa;
    return pa ? (void *)(uintptr_t)pa : NULL;
}

/* ==================== UART / Timer / RTC / Platform ==================== */
void serial_init(void) { g_rx_head = g_rx_tail = 0; }
void serial_putc(char c) { js_serial_putc((uint32_t)(uint8_t)c); }
void serial_puts(const char *s) {
    if (!s) return;
    while (*s) {
        if (*s == '\n') js_serial_putc('\r');
        js_serial_putc((uint32_t)(uint8_t)*s++);
    }
}
int serial_try_getc(void) {
    if (g_rx_head == g_rx_tail) return -1;
    int ch = (int)g_rx_buf[g_rx_tail];
    g_rx_tail = (g_rx_tail + 1U) & 1023U;
    return ch;
}

void gdt_init(void) {}
void idt_init(void) {}
void idt_register_irq(uint8_t v, irq_handler_t fn) { (void)v;(void)fn; }
void acpi_init(uint64_t p) { (void)p; kmemset(&g_acpi, 0, sizeof(g_acpi)); g_acpi.cpu_count = 1U; }
void apic_init(void) {}
void apic_eoi(void) {}
void apic_route_irq(uint8_t g, uint8_t v, uint8_t d) { (void)g;(void)v;(void)d; }
void smp_init(void) {}
void sched_init(void) {}
void acpi_poweroff(void) { kprintf("[WASM] Power off requested.\n"); }
void acpi_reboot(void)   { kprintf("[WASM] Reboot requested.\n"); }

void timer_init(uint32_t hz) { g_timer_hz = hz ? hz : 100U; g_boot_ms = js_now_ms(); }
uint64_t timer_ms(void) {
    double d = js_now_ms() - g_boot_ms;
    return (d > 0.0) ? (uint64_t)d : 0ULL;
}
uint64_t timer_ticks(void) { return (timer_ms() * (uint64_t)g_timer_hz) / 1000ULL; }
void timer_sleep_ms(uint64_t ms) { (void)ms; }

void rtc_read_time(uk_rtc_time_t *out) {
    if (!out) return;
    uint32_t ep = js_epoch_sec();
    uint32_t secs = ep % 86400U;
    int64_t z = (int64_t)(ep / 86400U) + 719468;
    int64_t era = (z >= 0 ? z : z - 146096) / 146097;
    uint64_t doe = (uint64_t)(z - era * 146097);
    uint64_t yoe = (doe - doe/1460 + doe/36524 - doe/146096) / 365;
    int64_t y = (int64_t)yoe + era * 400;
    uint64_t doy = doe - (365*yoe + yoe/4 - yoe/100);
    uint64_t mp = (5*doy + 2) / 153;
    uint64_t d = doy - (153*mp + 2)/5 + 1;
    uint64_t m = mp < 10 ? mp + 3 : mp - 9;
    if (m <= 2) y++;
    out->year   = (uint16_t)y;
    out->month  = (uint8_t)m;
    out->day    = (uint8_t)d;
    out->hour   = (uint8_t)(secs / 3600U);
    out->minute = (uint8_t)((secs % 3600U) / 60U);
    out->second = (uint8_t)(secs % 60U);
}

uint64_t rtc_to_unix_epoch(const uk_rtc_time_t *t) {
    (void)t;
    return (uint64_t)js_epoch_sec();
}

/* ==================== Subsystem Registries ==================== */
static uk_blk_dev_t *g_blks[16];
static int g_blk_cnt = 0;
static uint32_t g_blk_gen = 1U;

int uk_blk_register(uk_blk_dev_t *dev) {
    if (!dev || g_blk_cnt >= 16) return -1;
    dev->present = true;
    g_blks[g_blk_cnt++] = dev;
    g_blk_gen++;
    return 0;
}
int uk_blk_count(void) { return g_blk_cnt; }
uint32_t uk_blk_generation(void) { return g_blk_gen; }
void uk_blk_notify_change(void) { g_blk_gen++; }
void xhci_poll_hotplug(void) {}
uk_blk_dev_t *uk_blk_get(int idx) { return (idx >= 0 && idx < g_blk_cnt) ? g_blks[idx] : NULL; }
uk_blk_dev_t *uk_blk_find(const char *name) {
    for (int i = 0; i < g_blk_cnt; i++) if (kstrcmp(g_blks[i]->name, name) == 0) return g_blks[i];
    return NULL;
}

void hid_init(void) { g_hid_head = g_hid_tail = 0; }
void hid_push_event(const uk_hid_event_t *ev) {
    if (!ev) return;
    uint32_t nxt = (g_hid_head + 1U) & 255U;
    if (nxt == g_hid_tail) return;
    g_hid_q[g_hid_head] = *ev;
    g_hid_head = nxt;
}
int hid_pop_event(uk_hid_event_t *out) {
    if (!out || g_hid_head == g_hid_tail) return -1;
    *out = g_hid_q[g_hid_tail];
    g_hid_tail = (g_hid_tail + 1U) & 255U;
    return 0;
}
void hid_poll_drivers(void) {}
void hid_register_poller(void (*poll_fn)(void)) { (void)poll_fn; }

static const uk_audio_ops_t   *g_aud_ops = NULL;
static const uk_printer_ops_t *g_prn_ops = NULL;
static const uk_midi_ops_t    *g_mid_ops = NULL;
static const uk_scanner_ops_t *g_scn_ops = NULL;
static const uk_net_ops_t     *g_net_ops = NULL;
static const uk_x64_ops_t     *g_x64_ops = NULL;

void uk_audio_register(const uk_audio_ops_t *o)     { g_aud_ops = o; }
const uk_audio_ops_t *uk_audio_get(void)            { return g_aud_ops; }
void uk_audio_poll(void) { if (g_aud_ops && g_aud_ops->poll) g_aud_ops->poll(); }
void uk_printer_register(const uk_printer_ops_t *o) { g_prn_ops = o; }
const uk_printer_ops_t *uk_printer_get(void)        { return g_prn_ops; }
void uk_midi_register(const uk_midi_ops_t *o)       { g_mid_ops = o; }
const uk_midi_ops_t *uk_midi_get(void)              { return g_mid_ops; }
void uk_midi_poll(void) { if (g_mid_ops && g_mid_ops->poll) g_mid_ops->poll(); }
void uk_scanner_register(const uk_scanner_ops_t *o) { g_scn_ops = o; }
const uk_scanner_ops_t *uk_scanner_get(void)        { return g_scn_ops; }
void uk_net_register(const uk_net_ops_t *o)         { g_net_ops = o; }
const uk_net_ops_t *uk_net_get(void)                { return g_net_ops; }
void uk_x64_register(const uk_x64_ops_t *o)         { g_x64_ops = o; }
const uk_x64_ops_t *uk_x64_get(void)                { return g_x64_ops; }
static const uk_usb_serial_ops_t *g_usbser_ops = NULL;
void uk_usb_serial_register(const uk_usb_serial_ops_t *o) { g_usbser_ops = o; }
const uk_usb_serial_ops_t *uk_usb_serial_get(void)        { return g_usbser_ops; }
int usb_serial_driver_init(void)                          { return 0; }
void pci_enable_busmaster(const pci_dev_t *d)             { (void)d; }

void pci_init(void) {}
int pci_dev_count(void) { return 0; }
const pci_dev_t *pci_get_dev(int idx) { (void)idx; return NULL; }
uint32_t pci_cfg_read32(uint8_t b, uint8_t d, uint8_t f, uint16_t o) { (void)b;(void)d;(void)f;(void)o; return 0xFFFFFFFFU; }
void pci_cfg_write32(uint8_t b, uint8_t d, uint8_t f, uint16_t o, uint32_t v) { (void)b;(void)d;(void)f;(void)o;(void)v; }

void kmod_init_subsystem(void) {}
int kmod_load_memory(const char *n, const void *d, size_t s) { (void)n;(void)d;(void)s; return -1; }
int kmod_unload(const char *n) { (void)n; return -1; }
int kmod_count(void) { return 0; }
const uk_kmod_info_t *kmod_get(int i) { (void)i; return NULL; }

static int web_blk_read(uk_blk_dev_t *d, uint64_t lba, uint32_t count, void *buf) {
    (void)d;
    g_blk_reads++;
    return js_blk_read((uint32_t)lba, count, (uint32_t)(uintptr_t)buf);
}

static int web_blk_write(uk_blk_dev_t *d, uint64_t lba, uint32_t count, const void *buf) {
    (void)d;
    g_blk_writes++;
    return js_blk_write((uint32_t)lba, count, (uint32_t)(uintptr_t)buf);
}

/* ==================== Exported Wasm API ==================== */
__attribute__((export_name("wasm_get_rom_buf")))
uint32_t wasm_get_rom_buf(void) { return (uint32_t)(uintptr_t)g_rom_buf; }

__attribute__((export_name("wasm_get_ext_buf")))
uint32_t wasm_get_ext_buf(void) { return (uint32_t)(uintptr_t)g_ext_buf; }

__attribute__((export_name("wasm_boot")))
int32_t wasm_boot(uint32_t fb_w, uint32_t fb_h, uint32_t disk_sectors,
                  uint32_t rom_size, uint32_t ext_size) {
    if (fb_w < 320U || fb_w > 1280U) fb_w = 1024U;
    if (fb_h < 200U || fb_h > 960U)  fb_h = 768U;

    serial_init();
    timer_init(100U);
    hid_init();
    acpi_init(0);
    g_blk_cnt = 0;
    g_blk_reads = g_blk_writes = 0;

    kmemset(&g_wasm_bi, 0, sizeof(g_wasm_bi));
    g_wasm_bi.magic = BOOTINFO_MAGIC;
    g_wasm_bi.version = BOOTINFO_VERSION;
    g_wasm_bi.size = sizeof(BootInfo);

    pmm_init(&g_wasm_bi);
    heap_init();
    hmem_init(&g_wasm_bi);

    uint64_t fb_bytes = (uint64_t)fb_w * (uint64_t)fb_h * 4ULL;
    uint64_t fb_pa = pmm_alloc_pages((size_t)((fb_bytes + 4095ULL) / 4096ULL));
    if (!fb_pa) return -1;

    g_wasm_bi.fb.fb_phys = fb_pa;
    g_wasm_bi.fb.fb_size = fb_bytes;
    g_wasm_bi.fb.width   = fb_w;
    g_wasm_bi.fb.height  = fb_h;
    g_wasm_bi.fb.pitch   = fb_w;
    g_wasm_bi.fb.format  = BI_FB_FMT_RGBX8888;
    g_wasm_bi.total_usable_bytes = mm_total_ram_bytes();

    g_wasm_bi.kickstart_rom.phys_addr = (uint64_t)(uintptr_t)g_rom_buf;
    g_wasm_bi.kickstart_rom.size = (rom_size && rom_size <= ROM_BUF_BYTES) ? rom_size : ROM_BUF_BYTES;
    g_wasm_bi.kickstart_ext.phys_addr = (uint64_t)(uintptr_t)g_ext_buf;
    g_wasm_bi.kickstart_ext.size = (ext_size && ext_size <= EXT_BUF_BYTES) ? ext_size : EXT_BUF_BYTES;

    fb_init(&g_wasm_bi.fb);
    fb_console_set_colors(0xFFFFFFFFU, 0xFF0055AAU);
    fb_clear(0xFF0055AAU);
    fb_console_puts("================================================================\n");
    fb_console_puts("  Ai XBench 64 v0.7 / Ai X Rom v.07 WebAssembly Microkernel\n");
    fb_console_puts("  Ai-X-Web Edition (wasm32 / HTML5 Canvas)\n");
    fb_console_puts("================================================================\n");

    kprintf("\n================================================================\n");
    kprintf("  Ai X Rom v.07 WebAssembly Microkernel (Ai-X-Web / MC68060)\n");
    kprintf("  Linear RAM: %lu MiB | Framebuffer: %ux%u | Disk: %u MiB\n",
            (unsigned long)(mm_total_ram_bytes() >> 20), fb_w, fb_h, disk_sectors >> 11);
    kprintf("================================================================\n");

    (void)wpa2_driver_init();
    (void)bluetooth_driver_init();
    x64_host_init();

    if (disk_sectors > 0) {
        kmemset(&g_web_blk, 0, sizeof(g_web_blk));
        kstrncpy(g_web_blk.name, "web0", 15);
        kstrncpy(g_web_blk.model, "Ai-X-Web Virtual PFS3 Disk", 39);
        g_web_blk.sector_size = 512U;
        g_web_blk.total_sectors = disk_sectors;
        g_web_blk.read = web_blk_read;
        g_web_blk.write = web_blk_write;
        uk_blk_register(&g_web_blk);
        kprintf("[WEB-BLK] Registered web0: %u sectors (%u MiB)\n", disk_sectors, disk_sectors >> 11);
    }

    m68060_boot_init(&g_wasm_bi);
    return 0;
}

__attribute__((export_name("wasm_step")))
int32_t wasm_step(uint32_t max_insns) {
    return (int32_t)m68060_step_slice(max_insns);
}

__attribute__((export_name("wasm_fb_ptr")))
uint32_t wasm_fb_ptr(void) { return (uint32_t)(uintptr_t)fb_ptr(); }

__attribute__((export_name("wasm_fb_width")))
uint32_t wasm_fb_width(void) { return fb_width(); }

__attribute__((export_name("wasm_fb_height")))
uint32_t wasm_fb_height(void) { return fb_height(); }

__attribute__((export_name("wasm_fb_dirty")))
uint32_t wasm_fb_dirty(void) { return fb_dirty_seq(); }

__attribute__((export_name("wasm_push_serial_rx")))
void wasm_push_serial_rx(uint32_t ch) {
    uint32_t nxt = (g_rx_head + 1U) & 1023U;
    if (nxt != g_rx_tail) {
        g_rx_buf[g_rx_head] = (uint8_t)(ch & 0xFFU);
        g_rx_head = nxt;
    }
}

__attribute__((export_name("wasm_push_key")))
void wasm_push_key(uint32_t rawkey, uint32_t ascii, uint32_t pressed, uint32_t mods) {
    uk_hid_event_t ev;
    kmemset(&ev, 0, sizeof(ev));
    ev.type = pressed ? UK_HID_KEY_DOWN : UK_HID_KEY_UP;
    ev.amiga_rawkey = (uint8_t)(rawkey & 0x7FU);
    ev.ascii = (uint8_t)(ascii & 0xFFU);
    ev.modifiers = (uint8_t)(mods & 0x0FU);
    hid_push_event(&ev);
}

__attribute__((export_name("wasm_push_mouse_abs")))
void wasm_push_mouse_abs(int32_t x, int32_t y, uint32_t buttons) {
    uk_hid_event_t ev;
    kmemset(&ev, 0, sizeof(ev));
    ev.type = UK_HID_MOUSE_ABS;
    ev.dx = (int16_t)x;
    ev.dy = (int16_t)y;
    ev.buttons = (uint16_t)(buttons & 0x7U);
    hid_push_event(&ev);
}

__attribute__((export_name("wasm_get_stats_ptr")))
uint32_t wasm_get_stats_ptr(void) {
    m68060_get_wasm_stats(g_stats);
    g_stats[8] = g_blk_reads;
    g_stats[9] = g_blk_writes;
    return (uint32_t)(uintptr_t)g_stats;
}
