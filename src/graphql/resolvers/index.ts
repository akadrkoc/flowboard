import { queryResolvers } from "./queries";
import { mutationResolvers } from "./mutations";
import { accountMutations } from "./accountMutations";
import { boardMutations } from "./boardMutations";
import { invitationMutations } from "./invitationMutations";
import { typeResolvers } from "./types";
import { withIdValidation } from "@/graphql/idArguments";

export const resolvers = {
  Query: withIdValidation(queryResolvers),
  Mutation: withIdValidation({
    ...mutationResolvers,
    ...boardMutations,
    ...invitationMutations,
    ...accountMutations,
  }),
  ...typeResolvers,
};
