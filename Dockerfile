# Image du service cartographie FIDAK : API Go + site (frontend construit), un seul conteneur.
# Construire depuis la racine du dépôt : docker build --platform linux/amd64 -t dakargo/fidak .

FROM node:22-alpine AS front
WORKDIR /src
COPY backend/data backend/data
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci
COPY frontend frontend
RUN cd frontend && npm run build

FROM golang:1.27-alpine AS back
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /cartographie .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=back /cartographie /cartographie
COPY --from=front /src/frontend/dist /site
ENV PORT=8080 STATIC_DIR=/site
EXPOSE 8080
# UID numérique : Kubernetes (runAsNonRoot) doit pouvoir vérifier que ce n'est pas root.
USER 65532:65532
ENTRYPOINT ["/cartographie"]
