// Clarinet SDK types that `@stacks/clarinet-sdk` does not re-export. They are
// derived from `Simnet` instead of imported from `@stacks/clarinet-sdk-wasm`,
// so they always match the clarinet-sdk version the project installed.

import type { Simnet } from "@stacks/clarinet-sdk";

export type IContractInterface =
  ReturnType<Simnet["getContractsInterfaces"]> extends Map<string, infer I>
    ? I
    : never;

export type ContractInterfaceFunction = IContractInterface["functions"][number];
export type ContractInterfaceFunctionAccess =
  ContractInterfaceFunction["access"];
export type ContractInterfaceFunctionArg =
  ContractInterfaceFunction["args"][number];
export type ContractInterfaceFunctionOutput =
  ContractInterfaceFunction["outputs"];

export type IContractAST = ReturnType<Simnet["getContractAST"]>;

type ExpressionType = IContractAST["expressions"][number]["expr"];

export type Atom = Extract<ExpressionType, { Atom: unknown }>;
export type List = Extract<ExpressionType, { List: unknown }>;
export type TraitReference = Extract<
  ExpressionType,
  { TraitReference: unknown }
>;
