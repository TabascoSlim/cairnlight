// Shared by the scripts: which vault a command is for.
//   --vault=lab-docs   (or CAIRNLIGHT_VAULT=lab-docs); default: the Sherlock Holmes sample vault.
import { DEFAULT_VAULT, VAULTS, isVaultId, vaultById, type Vault } from "../src/lib/vaults";

export function vaultFromArgs(args: string[], env: Record<string, string | undefined> = process.env): Vault {
  const flag = args.find((a) => a.startsWith("--vault="))?.slice("--vault=".length);
  const id = flag ?? env.CAIRNLIGHT_VAULT ?? DEFAULT_VAULT.id;
  if (!isVaultId(id)) {
    throw new Error(`Unknown vault "${id}". Known vaults: ${VAULTS.map((v) => v.id).join(", ")}.`);
  }
  return vaultById(id);
}
