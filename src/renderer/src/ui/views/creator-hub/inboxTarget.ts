/** 别处点「去回复」「查看」要打开的：哪家店、哪个会话、只看哪一类（都可以不给） */
export type InboxTarget = { shopId?: string; conversationId?: string; filter?: 'unreply' }
