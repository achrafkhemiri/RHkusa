import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/users (GET) rejects requests without an access token', () => {
    return request(app.getHttpServer()).get('/users').expect(401);
  });

  it('/roles (GET) rejects requests without an access token', () => {
    return request(app.getHttpServer()).get('/roles').expect(401);
  });

  it('/employees (GET) rejects requests without an access token', () => {
    return request(app.getHttpServer()).get('/employees').expect(401);
  });

  it('/notifications (GET) rejects requests without an access token', () => {
    return request(app.getHttpServer()).get('/notifications').expect(401);
  });

  it('/certificates/templates (GET) rejects requests without an access token', () => {
    return request(app.getHttpServer())
      .get('/certificates/templates')
      .expect(401);
  });

  it('/payroll/periods (GET) rejects requests without an access token', () => {
    return request(app.getHttpServer()).get('/payroll/periods').expect(401);
  });

  it('/accounting/accounts (GET) rejects requests without an access token', () => {
    return request(app.getHttpServer()).get('/accounting/accounts').expect(401);
  });

  it('/legal/records (GET) rejects requests without an access token', () => {
    return request(app.getHttpServer()).get('/legal/records').expect(401);
  });

  afterEach(async () => {
    await app.close();
  });
});
