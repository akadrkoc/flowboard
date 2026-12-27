import {
  GraphQLError,
  Kind,
  OperationTypeNode,
  type ASTNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type SelectionSetNode,
  type ValidationRule,
  NoSchemaIntrospectionCustomRule,
} from "graphql";

const DEFAULT_MAX_DEPTH = 10;

function getMaxDepth(): number {
  const parsed = parseInt(process.env.GRAPHQL_MAX_DEPTH || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_DEPTH;
}

function collectFragments(
  document: ASTNode & { definitions: readonly ASTNode[] }
): Record<string, FragmentDefinitionNode> {
  const fragments: Record<string, FragmentDefinitionNode> = {};
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments[definition.name.value] = definition;
    }
  }
  return fragments;
}

/**
 * Folds a selection set into one number, visiting each fragment only once.
 * Without the cache, fragments that spread each other repeatedly would take
 * exponential time to walk.
 */
function createSelectionMeasure(
  fragments: Record<string, FragmentDefinitionNode>,
  measureField: (field: FieldNode, measure: MeasureSelections) => number,
  combine: (values: number[]) => number,
  fragmentCost: number
): MeasureSelections {
  const cache = new Map<string, number>();

  const measure: MeasureSelections = (selectionSet) =>
    combine(
      selectionSet.selections.map((selection) => {
        switch (selection.kind) {
          case Kind.FIELD:
            return measureField(selection, measure);
          case Kind.INLINE_FRAGMENT:
            return fragmentCost + measure(selection.selectionSet);
          case Kind.FRAGMENT_SPREAD: {
            const name = selection.name.value;
            const fragment = fragments[name];
            if (!fragment) return 0;
            if (!cache.has(name)) {
              // Placeholder that stops cycles; graphql-js rejects those itself.
              cache.set(name, 0);
              cache.set(name, fragmentCost + measure(fragment.selectionSet));
            }
            return cache.get(name)!;
          }
        }
      })
    );

  return measure;
}

type MeasureSelections = (selectionSet: SelectionSetNode) => number;

/** Fields with a selection set and fragments each add one level. */
export function createDepthLimitRule(maxDepth = getMaxDepth()): ValidationRule {
  return (context) => {
    const measureDepth = createSelectionMeasure(
      collectFragments(context.getDocument()),
      (field, measure) =>
        field.selectionSet ? 1 + measure(field.selectionSet) : 0,
      (depths) => depths.reduce((a, b) => Math.max(a, b), 0),
      1
    );

    return {
      OperationDefinition(node) {
        if (measureDepth(node.selectionSet) > maxDepth) {
          context.reportError(
            new GraphQLError(`Query exceeds maximum depth of ${maxDepth}`, {
              nodes: [node],
            })
          );
        }
      },
    };
  };
}

const ROOT_FIELD_LIMITS = { mutation: 5, query: 10 };

/**
 * Limits how many root fields one operation runs. Aliases let a single request
 * repeat a mutation hundreds of times while using one rate-limit slot.
 */
export function createRootFieldLimitRule(
  limits: { mutation: number; query: number } = ROOT_FIELD_LIMITS
): ValidationRule {
  return (context) => {
    const countFields = createSelectionMeasure(
      collectFragments(context.getDocument()),
      () => 1,
      (counts) => counts.reduce((a, b) => a + b, 0),
      0
    );

    return {
      OperationDefinition(node) {
        const isMutation = node.operation === OperationTypeNode.MUTATION;
        const limit = isMutation ? limits.mutation : limits.query;
        if (countFields(node.selectionSet) > limit) {
          context.reportError(
            new GraphQLError(
              `A request can contain at most ${limit} root ${
                isMutation ? "mutations" : "queries"
              }`,
              { nodes: [node] }
            )
          );
        }
      },
    };
  };
}

export function getGraphQLValidationRules(): ValidationRule[] {
  const rules: ValidationRule[] = [
    createDepthLimitRule(),
    createRootFieldLimitRule(),
  ];
  if (process.env.NODE_ENV === "production") {
    rules.push(NoSchemaIntrospectionCustomRule);
  }
  return rules;
}
