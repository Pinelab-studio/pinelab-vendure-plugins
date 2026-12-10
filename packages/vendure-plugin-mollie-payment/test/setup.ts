import nock from 'nock';

nock.disableNetConnect();
nock.enableNetConnect(/^(localhost|127\.0\.0\.1)(:\d+)?$/);
