export type Product = "gmail" | "calendar" | "drive";

export type ToolDefinition = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, unknown>>;
    readonly required?: readonly string[];
  };
};

export type ToolInit = {
  readonly method?: string;
  readonly body?: string;
};

export type ToolApi = (path: string, init?: ToolInit) => Promise<unknown>;

export const ATTACHMENT_LIMIT: number;

export const MESSAGE_LIMIT: number;

export const PRODUCTS: readonly Product[];

export const SCOPES: { readonly [P in Product]: readonly string[] };

export function isProduct(value: string): value is Product;

export function definitions(product: Product): readonly ToolDefinition[];

export function redactText(text: string, secrets: readonly string[]): string;

export function invoke(product: Product, name: string, args: unknown, api: ToolApi): Promise<unknown>;
