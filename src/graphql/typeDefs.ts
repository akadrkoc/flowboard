export const typeDefs = `#graphql
  type User {
    id: ID!
    email: String!
    name: String!
    image: String
    provider: String!
  }

  type Card {
    id: ID!
    title: String!
    description: String
    labels: [String!]!
    priority: String!
    dueDate: String
    storyPoints: Int!
    assigneeId: ID
    assigneeInitials: String!
    assigneeColor: String!
    columnId: ID!
    boardId: ID!
    order: Int!
    completedAt: String
    createdAt: String
    deletedAt: String
  }

  type Column {
    id: ID!
    name: String!
    boardId: ID!
    order: Int!
    cards: [Card!]!
  }

  type Board {
    id: ID!
    name: String!
    ownerId: ID!
    memberIds: [ID!]!
    columns: [Column!]!
  }

  type Sprint {
    id: ID!
    name: String!
    boardId: ID!
    startDate: String!
    endDate: String!
    isActive: Boolean!
  }

  type Comment {
    id: ID!
    text: String!
    cardId: ID!
    authorId: ID
    authorName: String!
    authorImage: String
    createdAt: String!
  }

  type Invitation {
    id: ID!
    email: String!
    boardName: String!
    invitedByName: String!
    expiresAt: String!
  }

  input CardInput {
    title: String
    description: String
    labels: [String!]
    priority: String
    dueDate: String
    storyPoints: Int
    assigneeId: ID
    assigneeInitials: String
    assigneeColor: String
  }

  type Subtask {
    id: ID!
    cardId: ID!
    title: String!
    completed: Boolean!
    order: Int!
  }

  type ActivityItem {
    id: ID!
    type: String!
    text: String!
    actorName: String!
    actorImage: String
    createdAt: String!
  }

  type Query {
    boards: [Board!]!
    board(id: ID!): Board
    me: User
    comments(cardId: ID!): [Comment!]!
    subtasks(cardId: ID!): [Subtask!]!
    activityFeed(cardId: ID!): [ActivityItem!]!
    boardMembers(boardId: ID!): [User!]!
    sprints(boardId: ID!): [Sprint!]!
    activeSprint(boardId: ID!): Sprint
    "Open invitations of a board, for its owner."
    boardInvitations(boardId: ID!): [Invitation!]!
    "Open invitations sent to the address of the current user."
    myInvitations: [Invitation!]!
  }

  type Mutation {
    createBoard(name: String!): Board!
    createCard(columnId: ID!, input: CardInput!): Card!
    moveCard(cardId: ID!, toColumnId: ID!, newIndex: Int!): Card!
    moveCards(cardIds: [ID!]!, toColumnId: ID!): [Card!]!
    updateCard(cardId: ID!, input: CardInput!): Card!
    deleteCard(cardId: ID!): Boolean!
    deleteCards(cardIds: [ID!]!): Boolean!
    restoreCard(cardId: ID!): Card!
    restoreCards(cardIds: [ID!]!): [Card!]!
    addColumn(boardId: ID!, name: String!): Column!
    renameColumn(columnId: ID!, name: String!): Column!
    deleteColumn(columnId: ID!): Boolean!
    renameBoard(boardId: ID!, name: String!): Board!
    transferBoard(boardId: ID!, userId: ID!): Board!
    deleteBoard(boardId: ID!): Boolean!
    inviteMember(boardId: ID!, email: String!): Invitation!
    cancelInvitation(invitationId: ID!): Boolean!
    acceptInvitation(invitationId: ID!): Board!
    declineInvitation(invitationId: ID!): Boolean!
    removeMember(boardId: ID!, userId: ID!): Board!
    addComment(cardId: ID!, text: String!): Comment!
    addSubtask(cardId: ID!, title: String!): Subtask!
    toggleSubtask(subtaskId: ID!): Subtask!
    updateSubtask(subtaskId: ID!, title: String!): Subtask!
    deleteSubtask(subtaskId: ID!): Boolean!
    createSprint(boardId: ID!, name: String!, startDate: String!, endDate: String!): Sprint!
    completeSprint(sprintId: ID!): Sprint!
    changePassword(currentPassword: String!, newPassword: String!): Boolean!
    signOutEverywhere: Boolean!
    deleteAccount(password: String!): Boolean!
  }
`;
