# Reproducible CekrekLabs SPA build, reconstructed from the active production image.
FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build
RUN set -- dist/assets/index-*.js; \
    test "$#" -eq 1; \
    cp "$1" dist/assets/app-current.js; \
    set -- dist/assets/index-*.css; \
    test "$#" -eq 1; \
    cp "$1" dist/assets/app-current.css

FROM nginx:1.27.5-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /usr/share/nginx/html/

EXPOSE 8080
