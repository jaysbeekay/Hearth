# The push relay (#1082). No dependencies and no build step: three files.
# Build from the repository root: docker build -f relay/Dockerfile relay
FROM node:26-alpine
WORKDIR /relay
COPY relay.mjs providers.mjs server.mjs ./
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
USER node
CMD ["node", "server.mjs"]
