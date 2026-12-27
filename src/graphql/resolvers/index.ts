import { queryResolvers } from "./queries";
import { mutationResolvers } from "./mutations";
import { typeResolvers } from "./types";
import { withIdValidation } from "@/graphql/idArguments";

export const resolvers = {
  Query: withIdValidation(queryResolvers),
  Mutation: withIdValidation(mutationResolvers),
  ...typeResolvers,
};
