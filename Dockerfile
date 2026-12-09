# syntax=docker/dockerfile:1
# Stage 1: build the web interface.
FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: C++ toolchain, server, scripts. The toolchain stays because scripts/run_*.sh run `make build`.
FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      cmake ninja-build g++ make git ca-certificates python3 util-linux bash \
 && rm -rf /var/lib/apt/lists/* \
 && g++ --version | head -1

# User sqt with the host's ids, so files it writes to bind-mounted results/ and data/ belong to the host user.
# The base image ships a user "ubuntu" on uid/gid 1000. A gid the image already has (20 on macOS, 100 "users") is
# reused as sqt's group; -o accepts a uid that is taken. chown names the gid, not the group.
ARG UID=1000
ARG GID=1000
RUN (getent passwd ubuntu >/dev/null && userdel -r ubuntu || true) \
 && (getent group ubuntu >/dev/null && groupdel ubuntu || true) \
 && (getent group "${GID}" >/dev/null || groupadd -g "${GID}" sqt) \
 && useradd -m -o -u "${UID}" -g "${GID}" -s /bin/bash sqt

WORKDIR /app
# C++ layers first: a change in results/, scripts/ or docs/ does not rebuild them.
COPY Makefile ./
COPY backend/ backend/
# One layer: a later chown of build/ would copy the whole tree (~500 MB) into a new layer. build/ must belong to sqt
# so a script's `make build` (a no-op rebuild) works; CMake fails on files it cannot chmod.
RUN cmake -S backend -B build -G Ninja -DCMAKE_BUILD_TYPE=Release && cmake --build build \
 && ctest --test-dir build --output-on-failure \
 && chown -R "sqt:${GID}" build

COPY --from=frontend /app/frontend/dist frontend/dist
COPY scripts/ scripts/
COPY docs/ docs/
COPY results/ results/
RUN mkdir -p data && chown -R "sqt:${GID}" results data

USER sqt
EXPOSE 8080
CMD ["build/sqt_server","--host","0.0.0.0","--port","8080","--static","frontend/dist","--results","results","--data","data"]
