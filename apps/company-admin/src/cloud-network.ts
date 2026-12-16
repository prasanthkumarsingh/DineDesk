export function networkFailure(error: unknown) {
    return error instanceof Error && /failed to fetch|fetch failed|networkerror|network request failed/i.test(error.message);
}

export function cloudMessage(error: Error) {
    return networkFailure(error)
        ? 'Cannot reach DineDesk cloud. Check your connection and try again.'
        : error.message;
}
