#!/bin/bash

TAG=$(date +"build-%y%m%d-%H%M%S")-$(git rev-parse --short HEAD)

echo "Starting Docker build with tag $TAG"

docker build -t docker.marcdif.com/comictracker:$TAG -f Dockerfile .

echo "Pushing to docker.marcdif.com/comictracker:$TAG"

docker push docker.marcdif.com/comictracker:$TAG

echo "Done!"
