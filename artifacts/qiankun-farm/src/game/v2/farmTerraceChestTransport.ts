export type FarmTerraceChestCommand = {tier: "F" | "L" | "X"; mode: "one" | "all"; id: string};
export type FarmTerraceChestTransport = {
  read(): Promise<unknown>;
  open(command: FarmTerraceChestCommand): Promise<unknown>;
};
