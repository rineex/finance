/** An exact, signed amount of Iranian rials. */
export class RialAmount {
  readonly #rials: bigint;

  private constructor(rials: bigint) {
    this.#rials = rials;
  }

  static fromRials(value: bigint): RialAmount {
    if (typeof value !== "bigint") throw new TypeError("Expected a bigint rial amount");
    return new RialAmount(value);
  }

  static fromInteger(value: number | string, unit: "rial" | "toman"): RialAmount {
    if (unit !== "rial" && unit !== "toman") throw new TypeError("Expected rial or toman");
    let integer: bigint;
    if (typeof value === "number" && Number.isSafeInteger(value)) {
      integer = BigInt(value);
    } else if (typeof value === "string" && /^-?\d+(?:\.0+)?$/.test(value)) {
      integer = BigInt(value.split(".")[0]);
    } else {
      throw new TypeError("Expected an exact integer amount");
    }

    return new RialAmount(unit === "toman" ? integer * 10n : integer);
  }

  add(other: RialAmount): RialAmount {
    return new RialAmount(this.#rials + other.#rials);
  }

  subtract(other: RialAmount): RialAmount {
    return new RialAmount(this.#rials - other.#rials);
  }

  equals(other: RialAmount): boolean {
    return this.#rials === other.#rials;
  }

  toRials(): bigint {
    return this.#rials;
  }
}
