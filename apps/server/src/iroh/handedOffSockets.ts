const handedOff = new WeakSet<object>();

/** Marks a socket the iroh process passed in, which has no network address of its own. */
export const markHandedOffSocket = (socket: object) => void handedOff.add(socket);

export const isHandedOffSocket = (socket: object) => handedOff.has(socket);
