# Pinned by digest, not just by tag: `node:26-alpine` is a moving target, so an
# unpinned build is not reproducible and silently picks up whatever the tag
# points at that day. This is the multi-arch index digest, so buildx still
# selects the right architecture.
#
# To update: docker buildx imagetools inspect node:26-alpine
FROM node:26-alpine@sha256:40cd011b55415bc894e45b02fdd5a5dfde056921b7d23a64c74f80497af48797 AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# The runner ships Next's standalone output (.next/standalone), which already
# holds the traced subset of node_modules the server needs. The one thing it
# can't hold is the Prisma CLI that docker-entrypoint.sh runs for `prisma
# migrate deploy`, so that gets its own small install from docker/migrate —
# rather than copying the root project's whole production node_modules
# (~280 MiB compressed of build tooling, mobile packages and Next itself) into
# the image just to reach one binary (#518).
FROM base AS migrate-deps
WORKDIR /opt/migrate
COPY docker/migrate/package.json docker/migrate/package-lock.json ./
RUN npm ci --omit=dev

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
# The commit shown in the account menu's Version row; .git isn't in the
# build context. Optional: without it the menu shows only the version.
ARG GIT_SHA=""
RUN npm run build
# npm installs both the glibc and musl builds of sharp's and libsql's native
# binaries, and the trace copies glibc ones into the standalone output. They
# can never load on Alpine (musl), so drop them rather than ship ~12 MiB of
# dead weight. The musl builds are kept (libsql's via
# outputFileTracingIncludes in next.config.ts).
RUN rm -rf .next/standalone/node_modules/@img/sharp-linux-* \
    .next/standalone/node_modules/@img/sharp-libvips-linux-* \
    .next/standalone/node_modules/@libsql/linux-*-gnu

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Some tooling (e.g. prisma's engine cache) writes under $HOME — point it at
# the app user's own home so nothing tries to write to /root after
# privileges are dropped.
ENV HOME=/home/node

# Upgrade already-installed OS packages to their latest patched versions
# (the base image's apk index can lag behind by the time this builds), then
# install tesseract-ocr + poppler-utils, which power document OCR/text-
# extraction for the "auto-fill from document" feature (see src/lib/documents).
#
# su-exec drops from root to the app user in docker-entrypoint.sh — see the
# comment there for why the entrypoint starts as root.
RUN apk upgrade --no-cache && \
    apk add --no-cache tesseract-ocr tesseract-ocr-data-eng poppler-utils su-exec && \
    # giflib's CVE-2026-26740 (HIGH, #336): the fixed 5.2.2-r2 build hasn't
    # been backported to the v3.24 stable repo as of 2026-08-29 — only
    # edge/main has it — so the `apk upgrade` above can't clear it no matter
    # how often this image is rebuilt. giflib itself isn't installed
    # directly; leptonica (tesseract-ocr's dependency) links libgif.so.7, and
    # edge's build keeps that soname unchanged, so pulling just this one
    # package from edge is a safe drop-in. Re-check whether this is still
    # needed next time the base image is bumped.
    # zlib's CVE-2026-4738 (CRITICAL): same story as of 2026-11-06, fixed in
    # 1.4-r0 on edge/main only, v3.24 still has 1.3.2-r1. libz.so.1 keeps its
    # soname, so the edge build is a drop-in for what links it. Drop this
    # once v3.24 ships 1.4.
    # busybox's CVE-2026-140044 (HIGH): same story as of 2026-12-12, fixed in
    # 1.38.0-r9 on edge/main only, v3.24 still has 1.37.0-r32. busybox-binsh
    # and ssl_client are built from the same source and require the matching
    # version, so all three move together; they only need musl's soname.
    # A minimum (>=) rather than an exact pin, because edge only keeps its
    # latest build and an exact version would stop resolving when it moves.
    # busybox's CVE-2026-124747 (HIGH, #752) is fixed in 1.38.0-r12, which
    # edge/main has for both x86_64 and aarch64 as of 2026-12-20, so that's
    # the minimum. Drop this once v3.24 ships 1.38.0-r12 or later.
    # sqlite's CVE-2026-119586 (HIGH, #752): fixed in 3.55.0-r0 on edge/main
    # only, v3.24 still has 3.54.1-r1. sqlite-libs comes in through nss
    # (poppler-utils) and only needs musl's soname. Drop this once v3.24
    # ships 3.55.0-r0.
    # musl's CVE-2026-107891 (HIGH, #1104): fixed in 1.2.6-r6, and v3.24 still
    # has 1.2.6-r5 as of 2026-12-30, while edge/main has 1.2.6-r9 for both
    # x86_64 and aarch64. That is the same upstream musl 1.2.6 with newer
    # Alpine patches, so everything built against v3.24's libc keeps loading.
    # musl-utils is built from the same source and moves with it. apk can't
    # hold two limits on one package, so the check after the install is the
    # upper limit: if edge has moved to a newer upstream musl, the build
    # stops here instead of shipping a libc nobody has looked at. That stops
    # release builds too, on purpose. Drop both once v3.24 ships 1.2.6-r6 or
    # later.
    apk add --no-cache --repository=https://dl-cdn.alpinelinux.org/alpine/edge/main 'giflib=5.2.2-r2' 'zlib=1.4-r0' \
        'busybox>=1.38.0-r12' 'busybox-binsh>=1.38.0-r12' 'ssl_client>=1.38.0-r12' 'sqlite-libs>=3.55.0-r0' \
        'musl>=1.2.6-r6' 'musl-utils>=1.2.6-r6' && \
    for pkg in musl musl-utils; do \
        apk info -e "$pkg~1.2.6" >/dev/null || \
        { echo "ERROR: the installed $pkg is not 1.2.6. Review the Dockerfile's musl pin before building." >&2; exit 1; }; \
    done

# The base image ships a full npm CLI under /usr/local/lib/node_modules/npm,
# bundled with npm's own vendored dependencies (tar, brace-expansion,
# ip-address, undici, etc. — at whatever versions happened to ship with
# whichever npm release "latest" resolves to at build time). Those are
# unrelated to this project's package-lock.json, so a CVE in them can't be
# fixed by any override here, and chasing npm's "latest" tag doesn't reliably
# clear them either — npm's own release still lags fixes for some of its
# vendored deps (#225). docker-entrypoint.sh calls the local prisma binary
# directly rather than going through npx, so nothing at runtime needs npm —
# strip it from the image outright rather than continuing to chase versions.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=migrate-deps /opt/migrate/node_modules /opt/migrate/node_modules
COPY docker/migrate/prisma.config.ts /opt/migrate/prisma.config.ts

# Ownership is set as each file is copied. A `chown -R node:node /app` after the
# copies rewrote every file into a new layer just to change its owner, which
# doubled the size of the image (#518). The app never writes outside
# /app/data, but Next keeps a runtime cache under .next, so the app files stay
# owned by `node` (uid/gid 1000, shipped with the base image) as before.
COPY --chown=node:node --from=builder /app/prisma ./prisma
COPY --chown=node:node --from=builder /app/public ./public
COPY --chown=node:node --from=builder /app/.next/standalone ./
COPY --chown=node:node --from=builder /app/.next/static ./.next/static
# Account recovery for a locked-out household (#810); needs only Node itself.
# Root-owned, unlike the rest: `docker exec` starts it as root, so the server's
# own user mustn't be able to change it.
COPY --from=builder /app/scripts/reset-password.mjs ./scripts/reset-password.mjs
COPY --chown=node:node --chmod=755 docker-entrypoint.sh ./docker-entrypoint.sh
RUN install -d -o node -g node /app/data

EXPOSE 3000

ENTRYPOINT ["./docker-entrypoint.sh"]
