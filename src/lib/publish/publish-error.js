/**
 * Why a post did not go out. `kind` decides what happens next:
 * reconnect: the login ended. refused: asking again gives the same answer. retry: nothing was posted, try again later.
 * unknown: the post may be live, so it must never be sent again.
 */
export class PublishError extends Error {
    constructor(kind, message) {
        super(message);
        this.kind = kind;
    }
}
