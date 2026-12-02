import { BleClient, type BleDevice } from "@capacitor-community/bluetooth-le";
import { Capacitor } from "@capacitor/core";
import type { ApiInvoice, ApiShop } from "../types";
import { buildReceiptBytes, printViaRawBT } from "./rawbtPrint";

const KEY = "ble_printer_id";
const CHUNK = 100; // ponytail: fixed chunk for all MTUs; raise if printing is slow
let ready = false;

// Finds the first writable characteristic, so no printer-specific UUIDs are hard-coded.
async function findWritable(deviceId: string) {
  for (const s of await BleClient.getServices(deviceId))
    for (const c of s.characteristics)
      if (c.properties.write || c.properties.writeWithoutResponse)
        return { service: s.uuid, char: c.uuid, noResp: !c.properties.write };
  throw new Error("No writable Bluetooth characteristic on this printer");
}

async function pickPrinter(): Promise<BleDevice> {
  if (!ready) { await BleClient.initialize(); ready = true; }
  const saved = localStorage.getItem(KEY);
  if (saved) return { deviceId: saved };
  // Shows the OS device picker; user chooses the RP328 ("80Printer-xxxx") once.
  const dev = await BleClient.requestDevice({ optionalServices: [] });
  localStorage.setItem(KEY, dev.deviceId);
  return dev;
}

export const forgetPrinter = () => localStorage.removeItem(KEY);

export async function printReceipt(inv: ApiInvoice, shop: ApiShop) {
  if (!Capacitor.isNativePlatform()) return printViaRawBT(inv, shop);
  const bytes = buildReceiptBytes(inv, shop);
  const { deviceId } = await pickPrinter();
  try {
    await BleClient.connect(deviceId);
    const { service, char, noResp } = await findWritable(deviceId);
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const view = new DataView(bytes.buffer, i, Math.min(CHUNK, bytes.length - i));
      await (noResp ? BleClient.writeWithoutResponse : BleClient.write)(deviceId, service, char, view);
    }
  } catch (e) {
    forgetPrinter(); // stale id (printer replaced/reset) -> re-pick next time
    throw e;
  } finally {
    await BleClient.disconnect(deviceId).catch(() => {});
  }
}
