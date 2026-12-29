export const GET_BOARDS_LIST_QUERY = `
  query GetBoards {
    boards { id name }
  }
`;

export const CREATE_BOARD_MUTATION = `
  mutation CreateBoard($name: String!) {
    createBoard(name: $name) { id name }
  }
`;

export const GET_BOARD_QUERY = `
  query GetBoard($id: ID!) {
    board(id: $id) {
      id
      name
      ownerId
      columns {
        id
        name
        order
        cards {
          id
          title
          description
          labels
          priority
          dueDate
          storyPoints
          assigneeId
          assigneeInitials
          assigneeColor
          columnId
          order
          completedAt
          createdAt
        }
      }
    }
  }
`;

export const CREATE_CARD_MUTATION = `
  mutation CreateCard($columnId: ID!, $input: CardInput!) {
    createCard(columnId: $columnId, input: $input) {
      id
      title
      labels
      priority
      dueDate
      storyPoints
      assigneeId
      assigneeInitials
      assigneeColor
      columnId
      order
      completedAt
    }
  }
`;

export const MOVE_CARD_MUTATION = `
  mutation MoveCard($cardId: ID!, $toColumnId: ID!, $newIndex: Int!) {
    moveCard(cardId: $cardId, toColumnId: $toColumnId, newIndex: $newIndex) {
      id
      columnId
      order
    }
  }
`;

export const MOVE_CARDS_MUTATION = `
  mutation MoveCards($cardIds: [ID!]!, $toColumnId: ID!) {
    moveCards(cardIds: $cardIds, toColumnId: $toColumnId) {
      id
    }
  }
`;

export const DELETE_CARDS_MUTATION = `
  mutation DeleteCards($cardIds: [ID!]!) {
    deleteCards(cardIds: $cardIds)
  }
`;

export const UPDATE_CARD_MUTATION = `
  mutation UpdateCard($cardId: ID!, $input: CardInput!) {
    updateCard(cardId: $cardId, input: $input) {
      id
      title
      labels
      priority
      dueDate
      storyPoints
      assigneeId
      assigneeInitials
      assigneeColor
      columnId
      order
    }
  }
`;

export const DELETE_CARD_MUTATION = `
  mutation DeleteCard($cardId: ID!) {
    deleteCard(cardId: $cardId)
  }
`;

export const RESTORE_CARDS_MUTATION = `
  mutation RestoreCards($cardIds: [ID!]!) {
    restoreCards(cardIds: $cardIds) {
      id
    }
  }
`;

export const ADD_COLUMN_MUTATION = `
  mutation AddColumn($boardId: ID!, $name: String!) {
    addColumn(boardId: $boardId, name: $name) {
      id
      name
      order
    }
  }
`;

export const RENAME_COLUMN_MUTATION = `
  mutation RenameColumn($columnId: ID!, $name: String!) {
    renameColumn(columnId: $columnId, name: $name) {
      id
      name
    }
  }
`;

export const DELETE_COLUMN_MUTATION = `
  mutation DeleteColumn($columnId: ID!) {
    deleteColumn(columnId: $columnId)
  }
`;

export const GET_COMMENTS_QUERY = `
  query GetComments($cardId: ID!) {
    comments(cardId: $cardId) {
      id
      text
      cardId
      authorName
      authorImage
      createdAt
    }
  }
`;

export const ADD_COMMENT_MUTATION = `
  mutation AddComment($cardId: ID!, $text: String!) {
    addComment(cardId: $cardId, text: $text) {
      id
      text
      cardId
      authorName
      authorImage
      createdAt
    }
  }
`;

export const GET_ACTIVITY_FEED_QUERY = `
  query GetActivityFeed($cardId: ID!) {
    activityFeed(cardId: $cardId) {
      id
      type
      text
      actorName
      actorImage
      createdAt
    }
  }
`;

export const GET_SUBTASKS_QUERY = `
  query GetSubtasks($cardId: ID!) {
    subtasks(cardId: $cardId) {
      id
      cardId
      title
      completed
      order
    }
  }
`;

export const ADD_SUBTASK_MUTATION = `
  mutation AddSubtask($cardId: ID!, $title: String!) {
    addSubtask(cardId: $cardId, title: $title) {
      id
      cardId
      title
      completed
      order
    }
  }
`;

export const TOGGLE_SUBTASK_MUTATION = `
  mutation ToggleSubtask($subtaskId: ID!) {
    toggleSubtask(subtaskId: $subtaskId) {
      id
      completed
    }
  }
`;

export const DELETE_SUBTASK_MUTATION = `
  mutation DeleteSubtask($subtaskId: ID!) {
    deleteSubtask(subtaskId: $subtaskId)
  }
`;

export const GET_BOARD_MEMBERS_QUERY = `
  query GetBoardMembers($boardId: ID!) {
    boardMembers(boardId: $boardId) {
      id
      name
      email
      image
    }
  }
`;

export const INVITE_MEMBER_MUTATION = `
  mutation InviteMember($boardId: ID!, $email: String!) {
    inviteMember(boardId: $boardId, email: $email) {
      id
    }
  }
`;

export const GET_BOARD_INVITATIONS_QUERY = `
  query GetBoardInvitations($boardId: ID!) {
    boardInvitations(boardId: $boardId) { id email expiresAt }
  }
`;

export const CANCEL_INVITATION_MUTATION = `
  mutation CancelInvitation($invitationId: ID!) {
    cancelInvitation(invitationId: $invitationId)
  }
`;

export const GET_MY_INVITATIONS_QUERY = `
  query GetMyInvitations {
    myInvitations { id boardName invitedByName }
  }
`;

export const ACCEPT_INVITATION_MUTATION = `
  mutation AcceptInvitation($invitationId: ID!) {
    acceptInvitation(invitationId: $invitationId) { id }
  }
`;

export const DECLINE_INVITATION_MUTATION = `
  mutation DeclineInvitation($invitationId: ID!) {
    declineInvitation(invitationId: $invitationId)
  }
`;

export const GET_ACCOUNT_QUERY = `
  query GetAccount {
    me { id name email }
    boards { id name ownerId }
  }
`;

/** "me" is null without a valid session. */
export const CHECK_SESSION_QUERY = `
  query CheckSession {
    me { id }
  }
`;

export const RENAME_BOARD_MUTATION = `
  mutation RenameBoard($boardId: ID!, $name: String!) {
    renameBoard(boardId: $boardId, name: $name) { id }
  }
`;

export const TRANSFER_BOARD_MUTATION = `
  mutation TransferBoard($boardId: ID!, $userId: ID!) {
    transferBoard(boardId: $boardId, userId: $userId) { id }
  }
`;

export const DELETE_BOARD_MUTATION = `
  mutation DeleteBoard($boardId: ID!) {
    deleteBoard(boardId: $boardId)
  }
`;

export const CHANGE_PASSWORD_MUTATION = `
  mutation ChangePassword($currentPassword: String!, $newPassword: String!) {
    changePassword(currentPassword: $currentPassword, newPassword: $newPassword)
  }
`;

export const SIGN_OUT_EVERYWHERE_MUTATION = `
  mutation SignOutEverywhere {
    signOutEverywhere
  }
`;

export const DELETE_ACCOUNT_MUTATION = `
  mutation DeleteAccount($password: String!) {
    deleteAccount(password: $password)
  }
`;

export const REMOVE_MEMBER_MUTATION = `
  mutation RemoveMember($boardId: ID!, $userId: ID!) {
    removeMember(boardId: $boardId, userId: $userId) {
      id
    }
  }
`;

export const GET_SPRINTS_QUERY = `
  query GetSprints($boardId: ID!) {
    sprints(boardId: $boardId) {
      id
      name
      startDate
      endDate
      isActive
    }
    activeSprint(boardId: $boardId) {
      id
      name
      startDate
      endDate
      isActive
    }
  }
`;

export const CREATE_SPRINT_MUTATION = `
  mutation CreateSprint($boardId: ID!, $name: String!, $startDate: String!, $endDate: String!) {
    createSprint(boardId: $boardId, name: $name, startDate: $startDate, endDate: $endDate) {
      id
      name
      startDate
      endDate
      isActive
    }
  }
`;

export const COMPLETE_SPRINT_MUTATION = `
  mutation CompleteSprint($sprintId: ID!) {
    completeSprint(sprintId: $sprintId) {
      id
      name
      isActive
    }
  }
`;
