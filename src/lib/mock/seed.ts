import type { Delivery, Hub, Lane, Plan, Vehicle } from "@/shared/types";
import { BULKY, CLOCK, HUB_CAPACITY, VEHICLE_CAPACITY } from "@/config/simulation";
import { legMin, roadKm } from "@/shared/geo";

export const NOW_MIN = CLOCK.nowMin; // simulated clock, see src/config/simulation.ts
const hubsRaw: Omit<Hub, "capacity">[] = [
  { id: "H-KLG", name: "SPX Shah Alam Mega Hub", type: "hub", lat: 3.0733, lng: 101.5185, load: 0.8 },
  { id: "H-KLG2", name: "SPX Klang Hub", type: "hub", lat: 3.0449, lng: 101.4455, load: 0.45 },
  { id: "H-PNG", name: "SPX Penang Hub", type: "hub", lat: 5.3117, lng: 100.4, load: 0.5 },
  { id: "H-IPH", name: "SPX Ipoh Hub", type: "hub", lat: 4.5975, lng: 101.0901, load: 0.4 },
  { id: "H-JHB", name: "SPX Johor Bahru Hub", type: "hub", lat: 1.4927, lng: 103.7414, load: 0.6 },
  { id: "H-KTN", name: "SPX Kuantan Hub", type: "hub", lat: 3.8077, lng: 103.326, load: 0.55 },
  { id: "C-KTE", name: "Kuala Terengganu Center", type: "center", lat: 5.3302, lng: 103.1408, load: 0.5 },
  { id: "H-KCH", name: "SPX Kuching Hub", type: "hub", lat: 1.5535, lng: 110.3593, load: 0.3 },
  { id: "H-BKI", name: "SPX Kota Kinabalu Hub", type: "hub", lat: 5.9804, lng: 116.0735, load: 0.3 },
  { id: "H-SBN", name: "SPX Seremban Hub", type: "hub", lat: 2.7258, lng: 101.9378, load: 0.4 },
];
export const mockHubs: Hub[] = hubsRaw.map((h) => ({ ...h, capacity: HUB_CAPACITY[h.id] ?? 20 }));
export const mockLanes: Lane[] = [
  ["H-KLG", "H-PNG"], ["H-KLG", "H-IPH"], ["H-KLG", "H-KLG2"], ["H-KLG", "H-JHB"], ["H-KLG", "H-KTN"], ["H-KTN", "C-KTE"], ["H-KLG", "H-KCH"], ["H-KCH", "H-BKI"], ["H-KLG", "H-SBN"],
].map(([from, to], i) => ({ id: `L${i + 1}`, from, to }));

const rnd = (n: number) => { const x = Math.sin(n * 9301 + 49297) * 233280; return x - Math.floor(x); };
const HUB_VEH: [string, number][] = [["H-KLG", 3], ["H-KLG2", 2], ["H-PNG", 2], ["H-IPH", 2], ["H-JHB", 2], ["H-KTN", 1], ["C-KTE", 1], ["H-KCH", 1], ["H-SBN", 1]];
const drivers = ["John Carter", "Sarah Lee", "Rachel Adams", "Henry Koh", "Tom Willis", "Steven Ma", "Aiman Yusof", "Mei Ling", "Raj Kumar", "Farah Aziz", "Daniel Tan", "Nur Aina", "Hafiz Omar", "Siti Noor", "Kamal Idris"];

export const mockVehicles: Vehicle[] = [];
export const mockDeliveries: Delivery[] = [];
export const mockPlan: Plan = {};
let n = 0, vi = 0;
for (const [hid, cnt] of HUB_VEH) {
  const hub = mockHubs.find((h) => h.id === hid)!;
  for (let i = 1; i <= cnt; i++) {
    vi++;
    const v: Vehicle = { id: `V-${hid.slice(2)}-${i}`, plate: `${["LBX", "PFX", "TXO", "RTX", "NRG", "SGR"][vi % 6]}-${2000 + vi * 331}`, driver: drivers[vi - 1],
      model: vi % 2 ? "2019 Ford Transit" : "Isuzu NPR", hubId: hid, lat: hub.lat + (rnd(vi) - 0.5) * 0.04, lng: hub.lng + (rnd(vi + 50) - 0.5) * 0.04,
      speedFactor: vi % 5 === 3 ? 1.3 : 1, capacity: 0 };
    v.capacity = VEHICLE_CAPACITY[v.model] ?? 6;
    mockVehicles.push(v);
    const left: Delivery[] = Array.from({ length: 4 }, () => {
      n++; const a = rnd(n * 3) * 6.283, r = 0.03 + rnd(n * 7) * 0.08;
      return { id: `DLV-${48200 + n}`, label: `SPXMY${7100000 + n * 37}`, lat: hub.lat + r * Math.sin(a), lng: hub.lng + r * Math.cos(a), windowStart: NOW_MIN - 60, promiseEnd: 0, serviceMin: 5,
        priority: (n % 5 === 0 ? 3 : n % 3 === 0 ? 2 : 1) as 1 | 2 | 3, units: n % BULKY.every === 0 ? BULKY.units : 1, vehicleId: v.id, hubId: hid, atHub: false, origVehicleId: v.id, origHubId: hid };
    });
    // nearest-neighbour order; promise = free-flow ETA + slack (tight for priority 3)
    let pos: { lat: number; lng: number } = v, t = NOW_MIN; const order: Delivery[] = [];
    while (left.length) {
      left.sort((a, b) => roadKm(pos, a) - roadKm(pos, b));
      const d = left.shift()!; t += legMin(pos, d, v.speedFactor, []).min;
      d.promiseEnd = Math.round(t + (d.priority === 3 ? 20 : 45)); t += d.serviceMin; pos = d; order.push(d);
    }
    order.forEach((d, j) => { d.atHub = j >= 2; }); // last two parcels still waiting at the hub
    mockDeliveries.push(...order); mockPlan[v.id] = order.map((d) => d.id);
  }
}

// Inland Penang demo locations. Keep generated route order, promises and custody unchanged.
mockHubs.find((h) => h.id === "H-PNG")!.lng = 100.435;
mockVehicles.find((v) => v.id === "V-PNG-2")!.lng = 100.43;
mockDeliveries.find((d) => d.id === "DLV-48224")!.lng = 100.425;
mockDeliveries.find((d) => d.id === "DLV-48221")!.lng = 100.427;
