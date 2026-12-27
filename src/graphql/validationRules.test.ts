import { describe, expect, it } from "vitest";
import { buildSchema, parse, validate } from "graphql";
import { createDepthLimitRule, createRootFieldLimitRule } from "./validationRules";

const schema = buildSchema(`
  type Query {
    board(id: ID!): Board
    boards: [Board!]!
  }
  type Board {
    id: ID!
    name: String!
    columns: [Column!]!
  }
  type Column {
    id: ID!
    cards: [Card!]!
  }
  type Card {
    id: ID!
    title: String!
  }
`);

describe("createDepthLimitRule", () => {
  it("rejects queries deeper than the configured limit", () => {
    const document = parse(`
      query DeepBoard {
        board(id: "1") {
          columns {
            cards {
              title
            }
          }
        }
      }
    `);

    const errors = validate(schema, document, [createDepthLimitRule(2)]);
    expect(errors.some((e) => e.message.includes("maximum depth"))).toBe(true);
  });

  it("allows shallow queries within the limit", () => {
    const document = parse(`
      query Boards {
        boards {
          id
          name
        }
      }
    `);

    const errors = validate(schema, document, [createDepthLimitRule(5)]);
    expect(errors).toHaveLength(0);
  });

  it("measures fragments at the root", () => {
    const deep = `board(id: "1") { columns { cards { title } } }`;
    for (const query of [
      `{ ...F } fragment F on Query { ${deep} }`,
      `{ ... on Query { ${deep} } }`,
    ]) {
      const errors = validate(schema, parse(query), [createDepthLimitRule(2)]);
      expect(errors.some((e) => e.message.includes("maximum depth"))).toBe(true);
    }
  });

  it("stays fast when fragments fan out exponentially", () => {
    // 9 levels with 20 spreads each would be 20^9 paths if walked naively.
    const levels = Array.from(
      { length: 9 },
      (_, i) =>
        `fragment F${i} on Query { ${
          i === 8 ? "boards { id }" : `...F${i + 1} `.repeat(20)
        } }`
    ).join("\n");
    const document = parse(`{ ...F0 } ${levels}`);
    const startedAt = performance.now();
    validate(schema, document, [createDepthLimitRule(20), createRootFieldLimitRule()]);
    expect(performance.now() - startedAt).toBeLessThan(200);
  });
});

describe("createRootFieldLimitRule", () => {
  const rule = createRootFieldLimitRule({ mutation: 5, query: 10 });
  const boards = (count: number, prefix = "a") =>
    Array.from({ length: count }, (_, i) => `${prefix}${i}: boards { id }`).join(" ");

  it("allows exactly the limit and rejects one more", () => {
    expect(validate(schema, parse(`{ ${boards(10)} }`), [rule])).toHaveLength(0);
    expect(validate(schema, parse(`{ ${boards(11)} }`), [rule])).toHaveLength(1);
  });

  it("adds up fields, nested fragments and repeated spreads", () => {
    const query = `
      { ${boards(4)} ...Outer ... on Query { ...Inner } }
      fragment Outer on Query { ...Inner }
      fragment Inner on Query { ${boards(4, "b")} }
    `;
    expect(validate(schema, parse(query), [rule])).toHaveLength(1);
  });

  it("does not hang on fragment cycles", () => {
    const query = `{ ...A } fragment A on Query { ...B } fragment B on Query { ...A }`;
    expect(() => validate(schema, parse(query), [rule])).not.toThrow();
  });
});
