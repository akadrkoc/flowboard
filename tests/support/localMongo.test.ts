import { describe, expect, it } from "vitest";
import { assertLocalMongoUri } from "./localMongo";

describe("assertLocalMongoUri", () => {
  it.each([
    undefined,
    "mongodb://127.0.0.1:27017/test",
    "mongodb://user:p%40ss@localhost:27017,127.0.0.1:27018/test?replicaSet=rs",
    "mongodb://[::1]:27017/test",
  ])("accepts %s", (uri) => {
    expect(() => assertLocalMongoUri(uri)).not.toThrow();
  });

  it.each([
    "mongodb+srv://user:secret@cluster0.example.mongodb.net/flowboard",
    "mongodb://user:secret@db.example.com:27017/flowboard",
    "mongodb://localhost:27017,db.example.com:27017/flowboard",
    "mongodb://localhost@db.example.com/flowboard",
    "mongodb://localhost.example.com/flowboard",
    "not a uri",
  ])("refuses %s without repeating it", (uri) => {
    expect(() => assertLocalMongoUri(uri)).toThrow(/^Refusing to run tests/);
    expect(() => assertLocalMongoUri(uri)).not.toThrow(/secret/);
  });
});
